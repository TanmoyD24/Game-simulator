const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const { Chess } = require('chess.js');
const { v4: uuidv4 } = require('uuid');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

app.use(express.static(path.join(__dirname, 'public')));

// ── Game Room Storage ──────────────────────────────────────────────
const rooms = new Map();
const playerRooms = new Map(); // socketId -> roomId

function createRoom(hostSocket, hostName) {
  const roomId = uuidv4().slice(0, 8).toUpperCase();
  const game = new Chess();
  rooms.set(roomId, {
    id: roomId,
    game,
    players: {
      white: { id: hostSocket.id, name: hostName },
      black: null
    },
    spectators: [],
    moveHistory: [],
    timestamps: {
      white: 600000, // 10 minutes in ms
      black: 600000
    },
    activeTimer: null,
    lastMoveTime: null,
    status: 'waiting', // waiting | playing | finished
    createdAt: Date.now()
  });
  playerRooms.set(hostSocket.id, roomId);
  return roomId;
}

function getRoomList() {
  const list = [];
  rooms.forEach((room) => {
    list.push({
      id: room.id,
      host: room.players.white?.name || 'Unknown',
      status: room.status,
      players: (room.players.white ? 1 : 0) + (room.players.black ? 1 : 0),
      spectators: room.spectators.length
    });
  });
  return list;
}

function formatTime(ms) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

// ── Timer Logic ────────────────────────────────────────────────────
function startTimer(room) {
  if (room.activeTimer) clearInterval(room.activeTimer);
  room.lastMoveTime = Date.now();

  room.activeTimer = setInterval(() => {
    const currentTurn = room.game.turn() === 'w' ? 'white' : 'black';
    const elapsed = Date.now() - room.lastMoveTime;
    const remaining = room.timestamps[currentTurn] - elapsed;

    if (remaining <= 0) {
      room.timestamps[currentTurn] = 0;
      clearInterval(room.activeTimer);
      room.status = 'finished';

      const winner = currentTurn === 'white' ? 'black' : 'white';
      io.to(room.id).emit('game:over', {
        reason: 'timeout',
        winner,
        message: `${room.players[winner]?.name || winner} wins on time!`
      });
      io.to(room.id).emit('game:state', getGameState(room));
    } else {
      // Broadcast timer update
      const whiteTime = currentTurn === 'white' ? remaining : room.timestamps.white;
      const blackTime = currentTurn === 'black' ? remaining : room.timestamps.black;
      io.to(room.id).emit('game:timer', {
        white: whiteTime,
        black: blackTime
      });
    }
  }, 200);
}

function switchTimer(room) {
  const prevTurn = room.game.turn() === 'w' ? 'black' : 'white'; // after move, turn has switched
  const elapsed = Date.now() - room.lastMoveTime;
  room.timestamps[prevTurn] = Math.max(0, room.timestamps[prevTurn] - elapsed);
  room.lastMoveTime = Date.now();
}

function getGameState(room) {
  const game = room.game;
  let status = 'playing';
  let result = null;

  if (game.isCheckmate()) {
    status = 'checkmate';
    result = game.turn() === 'w' ? 'black' : 'white';
  } else if (game.isDraw()) {
    status = 'draw';
    if (game.isStalemate()) result = 'stalemate';
    else if (game.isThreefoldRepetition()) result = 'repetition';
    else if (game.isInsufficientMaterial()) result = 'insufficient';
    else result = '50-move';
  } else if (game.isCheck()) {
    status = 'check';
  }

  return {
    fen: game.fen(),
    turn: game.turn(),
    status,
    result,
    moveHistory: room.moveHistory,
    players: {
      white: room.players.white?.name || null,
      black: room.players.black?.name || null
    },
    timestamps: { ...room.timestamps },
    roomStatus: room.status
  };
}

// ── Socket.io Handlers ─────────────────────────────────────────────
io.on('connection', (socket) => {
  console.log(`Player connected: ${socket.id}`);

  // Send room list on connect
  socket.emit('rooms:list', getRoomList());

  // Create a new room
  socket.on('room:create', ({ playerName }) => {
    const roomId = createRoom(socket, playerName || 'Player 1');
    socket.join(roomId);
    socket.emit('room:created', { roomId });
    const room = rooms.get(roomId);
    socket.emit('game:joined', { color: 'white', roomId, ...getGameState(room) });
    io.emit('rooms:list', getRoomList());
  });

  // Join an existing room
  socket.on('room:join', ({ roomId, playerName }) => {
    const room = rooms.get(roomId);
    if (!room) {
      socket.emit('error:message', { message: 'Room not found.' });
      return;
    }
    if (room.status === 'finished') {
      socket.emit('error:message', { message: 'This game has already ended.' });
      return;
    }
    if (room.players.black && room.players.white) {
      // Join as spectator
      room.spectators.push({ id: socket.id, name: playerName || 'Spectator' });
      playerRooms.set(socket.id, roomId);
      socket.join(roomId);
      socket.emit('game:spectating', { roomId, ...getGameState(room) });
      io.emit('rooms:list', getRoomList());
      return;
    }

    // Join as player
    room.players.black = { id: socket.id, name: playerName || 'Player 2' };
    room.status = 'playing';
    playerRooms.set(socket.id, roomId);
    socket.join(roomId);

    socket.emit('game:joined', { color: 'black', roomId, ...getGameState(room) });
    io.to(room.id).emit('game:started', getGameState(room));
    io.emit('rooms:list', getRoomList());

    // Start the chess clock
    startTimer(room);
  });

  // Handle a move
  socket.on('game:move', ({ roomId, from, to, promotion }) => {
    const room = rooms.get(roomId);
    if (!room || room.status !== 'playing') return;

    const game = room.game;
    const currentTurn = game.turn();
    const playerColor = room.players.white?.id === socket.id ? 'w' : 'b';

    if (currentTurn !== playerColor) {
      socket.emit('error:message', { message: 'Not your turn!' });
      return;
    }

    try {
      const move = game.move({ from, to, promotion: promotion || 'q' });
      if (!move) {
        socket.emit('error:message', { message: 'Invalid move.' });
        return;
      }

      // Record move
      room.moveHistory.push({
        from: move.from,
        to: move.to,
        san: move.san,
        color: move.color,
        piece: move.piece,
        captured: move.captured || null,
        number: Math.ceil(room.moveHistory.length / 2) + 1
      });

      // Switch timer
      switchTimer(room);

      // Check game end conditions
      const state = getGameState(room);
      if (state.status === 'checkmate' || state.status === 'draw') {
        room.status = 'finished';
        clearInterval(room.activeTimer);

        let message = '';
        if (state.status === 'checkmate') {
          const winnerName = room.players[state.result]?.name || state.result;
          message = `Checkmate! ${winnerName} wins!`;
        } else {
          message = `Draw by ${state.result}!`;
        }
        io.to(room.id).emit('game:over', {
          reason: state.status,
          winner: state.result,
          message
        });
      }

      io.to(room.id).emit('game:state', state);
      io.to(room.id).emit('game:moved', {
        from: move.from,
        to: move.to,
        san: move.san,
        piece: move.piece,
        color: move.color
      });
    } catch (e) {
      socket.emit('error:message', { message: 'Invalid move.' });
    }
  });

  // Resign
  socket.on('game:resign', ({ roomId }) => {
    const room = rooms.get(roomId);
    if (!room || room.status !== 'playing') return;

    const resignColor = room.players.white?.id === socket.id ? 'white' : 'black';
    const winner = resignColor === 'white' ? 'black' : 'white';

    room.status = 'finished';
    if (room.activeTimer) clearInterval(room.activeTimer);

    io.to(room.id).emit('game:over', {
      reason: 'resign',
      winner,
      message: `${room.players[winner]?.name || winner} wins by resignation!`
    });
    io.to(room.id).emit('game:state', getGameState(room));
    io.emit('rooms:list', getRoomList());
  });

  // Offer draw
  socket.on('game:draw-offer', ({ roomId }) => {
    const room = rooms.get(roomId);
    if (!room || room.status !== 'playing') return;

    const offeringColor = room.players.white?.id === socket.id ? 'white' : 'black';
    const opponentColor = offeringColor === 'white' ? 'black' : 'white';
    const opponentId = room.players[opponentColor]?.id;

    if (opponentId) {
      io.to(opponentId).emit('game:draw-offered', {
        from: room.players[offeringColor]?.name
      });
    }
  });

  // Accept draw
  socket.on('game:draw-accept', ({ roomId }) => {
    const room = rooms.get(roomId);
    if (!room || room.status !== 'playing') return;

    room.status = 'finished';
    if (room.activeTimer) clearInterval(room.activeTimer);

    io.to(room.id).emit('game:over', {
      reason: 'draw',
      winner: null,
      message: 'Game drawn by agreement!'
    });
    io.to(room.id).emit('game:state', getGameState(room));
    io.emit('rooms:list', getRoomList());
  });

  // Chat message
  socket.on('chat:message', ({ roomId, message, playerName }) => {
    io.to(roomId).emit('chat:message', {
      sender: playerName,
      message,
      timestamp: Date.now()
    });
  });

  // Refresh room list
  socket.on('rooms:refresh', () => {
    socket.emit('rooms:list', getRoomList());
  });

  // Disconnect
  socket.on('disconnect', () => {
    console.log(`Player disconnected: ${socket.id}`);
    const roomId = playerRooms.get(socket.id);
    if (!roomId) return;

    const room = rooms.get(roomId);
    if (!room) return;

    // Check if disconnected player was in the game
    let disconnectedColor = null;
    if (room.players.white?.id === socket.id) disconnectedColor = 'white';
    else if (room.players.black?.id === socket.id) disconnectedColor = 'black';

    if (disconnectedColor && room.status === 'playing') {
      room.status = 'finished';
      if (room.activeTimer) clearInterval(room.activeTimer);

      const winner = disconnectedColor === 'white' ? 'black' : 'white';
      io.to(room.id).emit('game:over', {
        reason: 'disconnect',
        winner,
        message: `${room.players[disconnectedColor]?.name} disconnected. ${room.players[winner]?.name || winner} wins!`
      });
      io.to(room.id).emit('game:state', getGameState(room));
    } else if (disconnectedColor && room.status === 'waiting') {
      // Host left before game started, remove room
      rooms.delete(roomId);
    }

    // Remove spectators
    if (room) {
      room.spectators = room.spectators.filter(s => s.id !== socket.id);
    }

    playerRooms.delete(socket.id);
    io.emit('rooms:list', getRoomList());
  });
});

// ── Cleanup old rooms every 30 minutes ─────────────────────────────
setInterval(() => {
  const now = Date.now();
  rooms.forEach((room, id) => {
    if (room.status === 'finished' && now - room.createdAt > 1800000) {
      if (room.activeTimer) clearInterval(room.activeTimer);
      rooms.delete(id);
    }
  });
}, 1800000);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`♔ Chess server running at http://localhost:${PORT}`);
});
