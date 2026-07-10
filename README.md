# ♔ ChessMaster — Real-time Multiplayer Chess

A beautiful, real-time multiplayer chess web application built with Node.js, Socket.io, and vanilla JavaScript.

![Chess](https://img.shields.io/badge/Game-Chess-7c5cfc?style=for-the-badge)
![Node](https://img.shields.io/badge/Node.js-20-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![Socket.io](https://img.shields.io/badge/Socket.io-4.x-010101?style=for-the-badge&logo=socketdotio)

## ✨ Features

- **Real-time Multiplayer** — Create/join rooms with unique codes
- **Full Chess Rules** — Validated by chess.js (castling, en passant, promotion, etc.)
- **Chess Clock** — 10-minute timer per player
- **Live Chat** — In-game messaging
- **Spectator Mode** — Watch ongoing games
- **Resign & Draw** — Offer draws and resign
- **Move History** — Algebraic notation sidebar
- **Premium Dark UI** — Glassmorphism, animations, responsive design

## 🚀 Quick Start

### Local Development

```bash
# Install dependencies
npm install

# Start the server
npm start
```

Open [http://localhost:3000](http://localhost:3000) in two browser tabs to play.

### Docker

```bash
# Build & run
docker compose up -d

# Or manually
docker build -t chessmaster .
docker run -p 3000:3000 chessmaster
```

## 🌐 Deployment

### GitHub Container Registry (Automatic)

Every push to `main` builds and pushes a Docker image to GHCR:

```bash
docker pull ghcr.io/<your-username>/game-simulator:latest
docker run -p 3000:3000 ghcr.io/<your-username>/game-simulator:latest
```

### Deploy to a VPS

```bash
# On your server
git clone https://github.com/<your-username>/Game-simulator.git
cd Game-simulator
docker compose up -d
```

### Deploy to Railway / Render / Fly.io

All three support Docker or Node.js — connect your GitHub repo and deploy directly.

> **Note:** GitHub Pages only serves static files. The multiplayer backend requires a Node.js host (Railway, Render, Fly.io, VPS, etc.).

## 📁 Project Structure

```
chess/
├── .github/workflows/deploy.yml   # CI/CD pipeline
├── public/
│   ├── index.html                  # Lobby + game UI
│   ├── css/style.css               # Dark theme
│   └── js/app.js                   # Client logic
├── server.js                       # Express + Socket.io server
├── Dockerfile                      # Container build
├── docker-compose.yml              # One-command deploy
└── package.json                    # Dependencies
```

## 🎮 How to Play

1. Open the app and enter your name
2. Click **Create Room** to host a game
3. Share the room code with a friend
4. Your friend enters the code and clicks **Join**
5. The game starts automatically — good luck!

## License

MIT
