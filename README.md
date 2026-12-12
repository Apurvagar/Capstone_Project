# AirShare 2.0

Gesture-controlled, multi-device file sharing built with Express, Socket.IO, WebRTC DataChannels and MediaPipe Hand Landmarker.

## Deploy on Render
1. Upload the contents of this folder to a new GitHub repository (keep `package.json`, `server.js`, and `public/` at the repository root).
2. In Render, create a **Web Service** connected to that repository.
3. Runtime: Node. Build command: `npm install`. Start command: `npm start`.
4. Deploy. Open the HTTPS Render URL on each device.

## Use
1. Open the same Render URL on each device.
2. Enter the same room code and press **Join room**.
3. Choose a folder (supported Chromium desktop browsers) or choose files (fallback).
4. Start camera, then enable gestures.
5. Select a file in the list and send it to all connected peers.

## Gesture controls
- Open palm: activate gesture mode.
- Pointing index finger: move the highlighted file based on vertical finger position in the camera frame.
- Thumbs up: select highlighted file.
- Closed fist: send selected file.
- Victory sign: clear selection.

## Important browser/platform notes
- A website cannot silently inspect the device's whole filesystem. Users must explicitly choose a folder or files.
- `showDirectoryPicker()` is supported mainly by Chromium desktop browsers over HTTPS. Other browsers use the file input fallback; mobile browser file/folder access varies.
- Camera access requires HTTPS (Render provides HTTPS) and user permission.
- WebRTC peer-to-peer connections may fail on restrictive networks because this starter uses public STUN servers only. A production deployment should configure a TURN service.
- Multi-device sharing uses a full mesh: each sender creates a separate WebRTC connection to every other room member. Very large rooms can use significant bandwidth and device resources.
- Files are sent in chunks. For very large files, consider adding transfer progress, resumable transfer and storage limits.
- The current hand-gesture detector is a prototype heuristic. Test and tune it for lighting, camera placement, and individual users.

## Security
This is a capstone prototype, not a hardened public file-sharing service. Room codes are not authentication. Anyone who knows a room code can join. Add access controls, rate limits, TURN credentials, and stricter transfer validation before public production use.
