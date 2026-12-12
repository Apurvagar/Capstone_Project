import { FilesetResolver, HandLandmarker } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/+esm";

const $ = id => document.getElementById(id);
const socket = io();
const rtcConfig = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }, { urls: "stun:stun1.l.google.com:19302" }] };
const CHUNK = 48 * 1024;
let room = null, peers = new Map(), files = [], selectedIndex = -1;
let cameraStream = null, landmarker = null, gestureEnabled = false, lastGesture = "", gestureSince = 0, lastActionAt = 0;
let receiveState = new Map();

function setStatus(message) { $("statusText").textContent = message; }
function setBadge(message, live=false) { $("connectionBadge").textContent = message; $("connectionBadge").classList.toggle("live", live); }
function prettySize(bytes) { if (bytes < 1024) return `${bytes} B`; if (bytes < 1048576) return `${(bytes/1024).toFixed(1)} KB`; return `${(bytes/1048576).toFixed(1)} MB`; }
function addActivity(title, detail) {
  const row = document.createElement("div"); row.className = "activity-item";
  const a = document.createElement("span"); a.textContent = title;
  const b = document.createElement("small"); b.textContent = detail;
  row.append(a,b); $("activityList").prepend(row);
  $("transferCount").textContent = `${$("activityList").children.length} activity item(s)`;
  const empty = $("activityList").querySelector(".activity-empty"); if (empty) empty.remove();
}
function updatePeers() {
  $("peerCount").textContent = peers.size;
  $("peerList").replaceChildren();
  for (const [id, entry] of peers) {
    const chip = document.createElement("span"); chip.className = "peer-chip";
    chip.textContent = `${entry.label || "Device"} · ${entry.channel?.readyState === "open" ? "ready" : "connecting"}`;
    $("peerList").append(chip);
  }
  if (room) setBadge(peers.size ? "Room connected" : "Waiting for devices", true);
}
function makePeer(id, initiator) {
  if (peers.has(id)) return peers.get(id);
  const pc = new RTCPeerConnection(rtcConfig);
  const entry = { pc, channel: null, label: `Device ${peers.size+1}` };
  peers.set(id, entry); updatePeers();
  pc.onicecandidate = e => { if (e.candidate) socket.emit("ice-candidate", { to:id, payload:e.candidate }); };
  pc.onconnectionstatechange = () => {
    if (["failed","closed","disconnected"].includes(pc.connectionState)) {
      if (pc.connectionState !== "disconnected") dropPeer(id);
    }
    updatePeers();
  };
  pc.ondatachannel = e => attachChannel(id, e.channel);
  if (initiator) attachChannel(id, pc.createDataChannel("airshare", { ordered:true }));
  return entry;
}
function attachChannel(id, channel) {
  const entry = peers.get(id); if (!entry) return;
  entry.channel = channel;
  channel.binaryType = "arraybuffer";
  channel.onopen = updatePeers;
  channel.onclose = updatePeers;
  channel.onmessage = event => handleData(id, event.data);
  updatePeers();
}
async function startOffer(id) {
  const entry = makePeer(id, true);
  const offer = await entry.pc.createOffer();
  await entry.pc.setLocalDescription(offer);
  socket.emit("offer", { to:id, payload:entry.pc.localDescription });
}
function dropPeer(id) {
  const entry = peers.get(id); if (entry) { try { entry.pc.close(); } catch {} }
  peers.delete(id); updatePeers();
}
socket.on("connect", () => { if (room) socket.emit("join-room", room); });
socket.on("room-joined", async data => {
  room = data.room;
  $("roomCode").value = room;
  $("joinBtn").disabled = true; $("leaveBtn").disabled = false;
  setStatus(`Joined ${room}. Waiting for devices or connecting to existing members.`);
  setBadge("Room connected", true);
  for (const id of data.peers || []) await startOffer(id);
  updatePeers();
});
socket.on("peer-joined", data => {
  setStatus("A new device joined. Establishing a direct connection…");
});
socket.on("offer", async msg => {
  try {
    const entry = makePeer(msg.from, false);
    await entry.pc.setRemoteDescription(new RTCSessionDescription(msg.payload));
    const answer = await entry.pc.createAnswer();
    await entry.pc.setLocalDescription(answer);
    socket.emit("answer", { to:msg.from, payload:entry.pc.localDescription });
    if (entry.pendingCandidates) for (const c of entry.pendingCandidates) await entry.pc.addIceCandidate(c);
    entry.pendingCandidates = [];
  } catch (e) { console.error(e); setStatus("Could not connect to a device. Please rejoin the room."); }
});
socket.on("answer", async msg => {
  const entry = peers.get(msg.from); if (!entry) return;
  try {
    await entry.pc.setRemoteDescription(new RTCSessionDescription(msg.payload));
    if (entry.pendingCandidates) for (const c of entry.pendingCandidates) await entry.pc.addIceCandidate(c);
    entry.pendingCandidates = [];
  } catch (e) { console.error(e); }
});
socket.on("ice-candidate", async msg => {
  const entry = peers.get(msg.from); if (!entry) return;
  try {
    const candidate = new RTCIceCandidate(msg.payload);
    if (entry.pc.remoteDescription) await entry.pc.addIceCandidate(candidate);
    else (entry.pendingCandidates ||= []).push(candidate);
  } catch (e) { console.warn("ICE candidate skipped", e); }
});
socket.on("peer-left", ({peerId}) => { dropPeer(peerId); setStatus("A device left the room."); });
socket.on("app-error", message => { setStatus(message); alert(message); });
socket.on("disconnect", () => { setBadge("Reconnecting…"); setStatus("Connection to AirShare server lost. Reconnecting…"); });

$("joinBtn").addEventListener("click", () => {
  const code = $("roomCode").value.trim().toUpperCase();
  if (!code) return setStatus("Enter a room code first.");
  room = code; socket.emit("join-room", code);
});
$("leaveBtn").addEventListener("click", () => {
  socket.emit("leave-room"); for (const id of [...peers.keys()]) dropPeer(id);
  room = null; $("joinBtn").disabled = false; $("leaveBtn").disabled = true;
  setBadge("Not connected"); setStatus("You left the room.");
});

function renderFiles() {
  const query = $("searchInput").value.toLowerCase();
  const visible = files.map((file,index)=>({file,index})).filter(x=>x.file.name.toLowerCase().includes(query));
  $("fileList").replaceChildren(); $("fileList").classList.toggle("empty", visible.length===0);
  $("fileCount").textContent = `${files.length} file(s)`;
  if (!visible.length) {
    const empty = document.createElement("div"); empty.className="empty-state";
    empty.innerHTML = "<span class='empty-icon'>▤</span><b>No matching files</b><span>Choose a folder or change your search.</span>";
    $("fileList").append(empty);
  }
  for (const item of visible) {
    const row = document.createElement("button"); row.className = "file-row" + (item.index===selectedIndex ? " active":"");
    row.type="button";
    const icon=document.createElement("span"); icon.className="file-icon"; icon.textContent="▧";
    const meta=document.createElement("span"); meta.className="file-meta";
    const name=document.createElement("span"); name.className="file-name"; name.textContent=item.file.webkitRelativePath || item.file.name;
    const size=document.createElement("span"); size.className="file-size"; size.textContent=prettySize(item.file.size);
    meta.append(name,size); row.append(icon,meta);
    row.addEventListener("click",()=>selectFile(item.index));
    $("fileList").append(row);
  }
  updateSelected();
}
function selectFile(index) {
  if (index<0 || index>=files.length) return;
  selectedIndex=index; renderFiles();
  const active=$("fileList").querySelector(".file-row.active"); if(active) active.scrollIntoView({block:"nearest"});
}
function updateSelected() {
  const file=files[selectedIndex];
  $("selectedName").textContent=file ? `${file.name} (${prettySize(file.size)})` : "No file selected";
  $("sendBtn").disabled=!file || peers.size===0 || ![...peers.values()].some(p=>p.channel?.readyState==="open");
}
function addFiles(fileList) {
  const incoming=[...fileList];
  const known=new Set(files.map(f=>`${f.name}:${f.size}:${f.lastModified}`));
  for (const f of incoming) if(!known.has(`${f.name}:${f.size}:${f.lastModified}`)) files.push(f);
  files.sort((a,b)=>a.name.localeCompare(b.name));
  if(files.length && selectedIndex<0) selectedIndex=0;
  renderFiles();
  $("folderHint").textContent=`${files.length} file(s) available. Choose one, or use gestures to navigate.`;
}
$("folderBtn").addEventListener("click", async () => {
  if ("showDirectoryPicker" in window) {
    try {
      const handle=await window.showDirectoryPicker({mode:"read"});
      const found=[];
      async function walk(dir,prefix="") {
        for await (const [name,child] of dir.entries()) {
          if(child.kind==="file") { const f=await child.getFile(); try { Object.defineProperty(f,"webkitRelativePath",{value:prefix+name}); } catch {} found.push(f); }
          else if(child.kind==="directory") await walk(child,prefix+name+"/");
        }
      }
      await walk(handle);
      addFiles(found);
      $("folderHint").textContent=`Folder "${handle.name}" loaded. Browser access is permission-based.`;
    } catch(e) { if(e.name!=="AbortError") { console.error(e); $("folderInput").click(); } }
  } else {
    $("folderInput").click();
  }
});
$("filesBtn").addEventListener("click",()=>$("fileInput").click());
$("folderInput").addEventListener("change",e=>addFiles(e.target.files));
$("fileInput").addEventListener("change",e=>addFiles(e.target.files));
$("searchInput").addEventListener("input",renderFiles);
$("sendBtn").addEventListener("click",()=>sendSelected());

async function sendSelected() {
  const file=files[selectedIndex]; if(!file) return;
  const ready=[...peers.entries()].filter(([,p])=>p.channel?.readyState==="open");
  if(!ready.length) { setStatus("No connected receiving devices yet."); return; }
  const transferId=crypto.randomUUID();
  const metadata={type:"file-start",transferId,name:file.name,size:file.size,mime:file.type||"application/octet-stream",lastModified:file.lastModified};
  let sent=0;
  for(const [id,entry] of ready) {
    const ch=entry.channel;
    try {
      ch.send(JSON.stringify(metadata));
      for(let offset=0;offset<file.size;offset+=CHUNK) {
        const chunk=file.slice(offset,Math.min(offset+CHUNK,file.size));
        const buffer=await chunk.arrayBuffer();
        while(ch.bufferedAmount > 1024*1024) await new Promise(r=>setTimeout(r,30));
        ch.send(buffer);
      }
      ch.send(JSON.stringify({type:"file-end",transferId}));
      sent++;
    } catch(e) { console.error(e); }
  }
  addActivity(`Sent ${file.name}`,`To ${sent} device(s) · ${prettySize(file.size)}`);
  setStatus(`Transfer sent to ${sent} connected device(s).`);
}
function handleData(peerId,data) {
  if(typeof data==="string") {
    let msg; try { msg=JSON.parse(data); } catch { return; }
    if(msg.type==="file-start") receiveState.set(msg.transferId,{...msg,chunks:[],received:0,peerId});
    if(msg.type==="file-end") {
      const state=receiveState.get(msg.transferId); if(!state) return;
      const blob=new Blob(state.chunks,{type:state.mime});
      const url=URL.createObjectURL(blob);
      const a=document.createElement("a"); a.href=url; a.download=state.name; a.textContent=`Download ${state.name}`;
      const row=document.createElement("div"); row.className="activity-item";
      const left=document.createElement("span"); left.textContent=`Received ${state.name}`;
      const right=document.createElement("small"); right.append(a);
      row.append(left,right); $("activityList").prepend(row);
      $("transferCount").textContent=`${$("activityList").children.length} activity item(s)`;
      const empty=$("activityList").querySelector(".activity-empty"); if(empty) empty.remove();
      receiveState.delete(msg.transferId);
    }
  } else {
    for(const state of receiveState.values()) if(state.peerId===peerId) { state.chunks.push(data); state.received+=data.byteLength; break; }
  }
}

// --- MediaPipe hand landmark gesture controls ---
const sleep = ms => new Promise(resolve=>setTimeout(resolve,ms));
function fingersUp(lm) {
  const wrist=lm[0];
  const tips=[8,12,16,20], pips=[6,10,14,18];
  return tips.map((tip,i)=>lm[tip].y < lm[pips[i]].y);
}
function classifyGesture(lm) {
  const up=fingersUp(lm);
  const thumb=lm[4].x < lm[3].x; // mirrored preview; approximate thumb extension
  const count=up.filter(Boolean).length;
  if(count===4 && thumb) return "open";
  if(count===1 && up[0]) return "point";
  if(count===0 && thumb) return "thumbs";
  if(count===0 && !thumb) return "fist";
  if(count===2 && up[0] && up[1]) return "victory";
  return "none";
}
async function startCamera() {
  try {
    cameraStream=await navigator.mediaDevices.getUserMedia({video:{facingMode:"user",width:{ideal:640},height:{ideal:480}},audio:false});
    $("camera").srcObject = cameraStream;
$("cameraPlaceholder").hidden = true;
$("camera").muted = true;
await $("camera").play();
console.log("Camera stream attached:", $("camera").srcObject);
console.log("Video dimensions:", $("camera").videoWidth, $("camera").videoHeight);
    await $("camera").play();
    const vision=await FilesetResolver.forVisionTasks("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm");
    landmarker=await HandLandmarker.createFromOptions(vision,{
      baseOptions:{modelAssetPath:"https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",delegate:"CPU"},
      runningMode:"VIDEO",numHands:1
    });
    $("cameraBtn").textContent="Stop camera"; $("gestureBtn").disabled=false;
    $("gestureStatus").textContent="Camera ready. Enable gestures when your hand is visible.";
    setInterval(detectGesture,100);
  } catch(e) {
    console.error(e);
$("gestureStatus").textContent="Camera error: " + e.name + " - " + e.message;
alert("Camera error: " + e.name + " - " + e.message);
    alert("Could not start the camera. Please allow camera access and try again.");
  }
}
function stopCamera() {
  if(cameraStream) cameraStream.getTracks().forEach(t=>t.stop());
  cameraStream=null; landmarker=null; gestureEnabled=false;
  $("camera").srcObject=null; $("cameraPlaceholder").hidden=false;
  $("cameraBtn").textContent="Start camera"; $("gestureBtn").textContent="Enable gestures";
  $("gestureBtn").disabled=true; $("gestureBadge").textContent="Off";
}
$("cameraBtn").addEventListener("click",()=>cameraStream?stopCamera():startCamera());
$("gestureBtn").addEventListener("click",()=>{
  gestureEnabled=!gestureEnabled;
  $("gestureBtn").textContent=gestureEnabled?"Disable gestures":"Enable gestures";
  $("gestureBadge").textContent=gestureEnabled?"On":"Off";
  $("gestureBadge").classList.toggle("live",gestureEnabled);
  $("gestureStatus").textContent=gestureEnabled?"Show an open palm to activate, then point at a file.":"Gesture control paused.";
});
let lastVideoTime=-1;
function detectGesture() {
  if(!landmarker || !$("camera").videoWidth) return;
  const video=$("camera");
  if(video.currentTime===lastVideoTime) return;
  lastVideoTime=video.currentTime;
  const result=landmarker.detectForVideo(video,performance.now());
  if(!gestureEnabled || !result.landmarks?.length) { if(gestureEnabled) $("gestureOverlay").textContent="Show your hand…"; return; }
  const lm=result.landmarks[0], gesture=classifyGesture(lm);
  $("gestureOverlay").textContent=`Detected: ${gesture}`;
  if(gesture!==lastGesture){lastGesture=gesture;gestureSince=Date.now();return;}
  if(Date.now()-gestureSince<650 || Date.now()-lastActionAt<1200) return;
  if(gesture==="open") {
    $("gestureStatus").textContent="Gesture mode active. Point toward a file to highlight it.";
    lastActionAt=Date.now();
  } else if(gesture==="point" && files.length) {
    const y=lm[8].y;
    const index=Math.min(files.length-1,Math.max(0,Math.floor(y*files.length)));
    selectFile(index); $("gestureStatus").textContent=`Highlighted ${files[index].name}. Show thumbs up to select.`;
    lastActionAt=Date.now();
  } else if(gesture==="thumbs" && selectedIndex>=0) {
    $("gestureStatus").textContent=`Selected ${files[selectedIndex].name}. Close your fist to send.`;
    addActivity(`Selected ${files[selectedIndex].name}`,"Gesture confirmation");
    lastActionAt=Date.now();
  } else if(gesture==="fist" && selectedIndex>=0) {
    sendSelected(); lastActionAt=Date.now();
  } else if(gesture==="victory") {
    selectedIndex=-1; renderFiles(); $("gestureStatus").textContent="Selection cleared.";
    lastActionAt=Date.now();
  }
}
window.addEventListener("beforeunload",()=>{if(cameraStream)cameraStream.getTracks().forEach(t=>t.stop());});
