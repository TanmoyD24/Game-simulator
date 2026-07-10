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

// ══════════════════════════════════════════════════════════════════
//  SHARED UTILITIES
// ══════════════════════════════════════════════════════════════════

function genRoomId() {
  return uuidv4().slice(0, 8).toUpperCase();
}

// ══════════════════════════════════════════════════════════════════
//  CHESS GAME
// ══════════════════════════════════════════════════════════════════

const chessRooms = new Map();
const chessPlayerRooms = new Map();

function createChessRoom(hostSocket, hostName) {
  const roomId = genRoomId();
  const game = new Chess();
  chessRooms.set(roomId, {
    id: roomId, game,
    players: { white: { id: hostSocket.id, name: hostName }, black: null },
    spectators: [], moveHistory: [],
    timestamps: { white: 600000, black: 600000 },
    activeTimer: null, lastMoveTime: null,
    status: 'waiting', createdAt: Date.now()
  });
  chessPlayerRooms.set(hostSocket.id, roomId);
  return roomId;
}

function getChessRoomList() {
  const list = [];
  chessRooms.forEach((room) => {
    list.push({
      id: room.id, host: room.players.white?.name || 'Unknown',
      status: room.status,
      players: (room.players.white ? 1 : 0) + (room.players.black ? 1 : 0),
      spectators: room.spectators.length
    });
  });
  return list;
}

function startChessTimer(room) {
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
      io.to(room.id).emit('game:over', { reason: 'timeout', winner, message: `${room.players[winner]?.name || winner} wins on time!` });
      io.to(room.id).emit('game:state', getChessGameState(room));
    } else {
      const whiteTime = currentTurn === 'white' ? remaining : room.timestamps.white;
      const blackTime = currentTurn === 'black' ? remaining : room.timestamps.black;
      io.to(room.id).emit('game:timer', { white: whiteTime, black: blackTime });
    }
  }, 200);
}

function switchChessTimer(room) {
  const prevTurn = room.game.turn() === 'w' ? 'black' : 'white';
  const elapsed = Date.now() - room.lastMoveTime;
  room.timestamps[prevTurn] = Math.max(0, room.timestamps[prevTurn] - elapsed);
  room.lastMoveTime = Date.now();
}

function getChessGameState(room) {
  const game = room.game;
  let status = 'playing', result = null;
  if (game.isCheckmate()) { status = 'checkmate'; result = game.turn() === 'w' ? 'black' : 'white'; }
  else if (game.isDraw()) {
    status = 'draw';
    if (game.isStalemate()) result = 'stalemate';
    else if (game.isThreefoldRepetition()) result = 'repetition';
    else if (game.isInsufficientMaterial()) result = 'insufficient';
    else result = '50-move';
  } else if (game.isCheck()) status = 'check';
  return {
    fen: game.fen(), turn: game.turn(), status, result,
    moveHistory: room.moveHistory,
    players: { white: room.players.white?.name || null, black: room.players.black?.name || null },
    timestamps: { ...room.timestamps }, roomStatus: room.status
  };
}

// ══════════════════════════════════════════════════════════════════
//  SNAKE & LADDER GAME
// ══════════════════════════════════════════════════════════════════

const snlRooms = new Map();
const snlPlayerRooms = new Map();

const SNAKES = { 16: 6, 47: 26, 49: 11, 56: 53, 62: 19, 64: 60, 87: 24, 93: 73, 95: 75, 98: 78 };
const LADDERS = { 1: 38, 4: 14, 9: 31, 21: 42, 28: 84, 36: 44, 51: 67, 71: 91, 80: 100 };
const PLAYER_COLORS = ['#7c5cfc', '#4ade80', '#f43f5e', '#fbbf24'];

function createSnlRoom(hostSocket, hostName) {
  const roomId = genRoomId();
  snlRooms.set(roomId, {
    id: roomId,
    players: [{ id: hostSocket.id, name: hostName, color: PLAYER_COLORS[0] }],
    positions: [0],
    currentTurn: 0,
    status: 'waiting', // waiting | playing | finished
    createdAt: Date.now()
  });
  snlPlayerRooms.set(hostSocket.id, roomId);
  return roomId;
}

function getSnlRoomList() {
  const list = [];
  snlRooms.forEach((room) => {
    list.push({
      id: room.id,
      host: room.players[0]?.name || 'Unknown',
      status: room.status,
      players: room.players.length,
      maxPlayers: 4
    });
  });
  return list;
}

function getSnlState(room) {
  return {
    positions: [...room.positions],
    currentTurn: room.currentTurn,
    players: room.players.map(p => ({ name: p.name, color: p.color })),
    status: room.status
  };
}

// ══════════════════════════════════════════════════════════════════
//  HIDE & SEEK GAME
// ══════════════════════════════════════════════════════════════════

const hsRooms = new Map();
const hsPlayerRooms = new Map();
const HS_MAP_SIZE = 15;
const HS_VISIBILITY = 3;
const HS_HIDE_TIME = 15;
const HS_SEEK_TIME = 60;

function generateMap() {
  const map = [];
  for (let r = 0; r < HS_MAP_SIZE; r++) {
    const row = [];
    for (let c = 0; c < HS_MAP_SIZE; c++) {
      // Edges are always clear, ~25% walls inside
      if (r === 0 || r === HS_MAP_SIZE - 1 || c === 0 || c === HS_MAP_SIZE - 1) {
        row.push(0); // open
      } else {
        row.push(Math.random() < 0.25 ? 1 : 0); // 1 = wall
      }
    }
    map.push(row);
  }
  // Ensure some key positions are clear
  map[1][1] = 0; map[1][2] = 0; map[2][1] = 0;
  map[HS_MAP_SIZE - 2][HS_MAP_SIZE - 2] = 0;
  return map;
}

function getVisibleCells(map, pos, radius, hiderPos) {
  const visible = [];
  for (let r = pos.row - radius; r <= pos.row + radius; r++) {
    for (let c = pos.col - radius; c <= pos.col + radius; c++) {
      if (r >= 0 && r < HS_MAP_SIZE && c >= 0 && c < HS_MAP_SIZE) {
        const hasHider = hiderPos && hiderPos.row === r && hiderPos.col === c;
        visible.push({ row: r, col: c, type: map[r][c], hasHider });
      }
    }
  }
  return visible;
}

function createHsRoom(hostSocket, hostName) {
  const roomId = genRoomId();
  const map = generateMap();
  hsRooms.set(roomId, {
    id: roomId,
    map,
    players: {
      hider: { id: hostSocket.id, name: hostName, pos: null },
      seeker: null
    },
    phase: 'waiting', // waiting | hiding | seeking | finished
    timer: null,
    timeLeft: 0,
    createdAt: Date.now()
  });
  hsPlayerRooms.set(hostSocket.id, roomId);
  return roomId;
}

function getHsRoomList() {
  const list = [];
  hsRooms.forEach((room) => {
    list.push({
      id: room.id,
      host: room.players.hider?.name || 'Unknown',
      status: room.phase,
      players: (room.players.hider ? 1 : 0) + (room.players.seeker ? 1 : 0)
    });
  });
  return list;
}

// ══════════════════════════════════════════════════════════════════
//  SOCKET.IO HANDLERS
// ══════════════════════════════════════════════════════════════════

io.on('connection', (socket) => {
  console.log(`Player connected: ${socket.id}`);

  // ─── CHESS EVENTS ──────────────────────────────────────────────
  socket.emit('rooms:list', getChessRoomList());

  socket.on('room:create', ({ playerName }) => {
    const roomId = createChessRoom(socket, playerName || 'Player 1');
    socket.join(roomId);
    socket.emit('room:created', { roomId });
    const room = chessRooms.get(roomId);
    socket.emit('game:joined', { color: 'white', roomId, ...getChessGameState(room) });
    io.emit('rooms:list', getChessRoomList());
  });

  socket.on('room:join', ({ roomId, playerName }) => {
    const room = chessRooms.get(roomId);
    if (!room) { socket.emit('error:message', { message: 'Room not found.' }); return; }
    if (room.status === 'finished') { socket.emit('error:message', { message: 'Game has ended.' }); return; }
    if (room.players.black && room.players.white) {
      room.spectators.push({ id: socket.id, name: playerName || 'Spectator' });
      chessPlayerRooms.set(socket.id, roomId);
      socket.join(roomId);
      socket.emit('game:spectating', { roomId, ...getChessGameState(room) });
      io.emit('rooms:list', getChessRoomList());
      return;
    }
    room.players.black = { id: socket.id, name: playerName || 'Player 2' };
    room.status = 'playing';
    chessPlayerRooms.set(socket.id, roomId);
    socket.join(roomId);
    socket.emit('game:joined', { color: 'black', roomId, ...getChessGameState(room) });
    io.to(room.id).emit('game:started', getChessGameState(room));
    io.emit('rooms:list', getChessRoomList());
    startChessTimer(room);
  });

  socket.on('game:move', ({ roomId, from, to, promotion }) => {
    const room = chessRooms.get(roomId);
    if (!room || room.status !== 'playing') return;
    const game = room.game;
    const playerColor = room.players.white?.id === socket.id ? 'w' : 'b';
    if (game.turn() !== playerColor) { socket.emit('error:message', { message: 'Not your turn!' }); return; }
    try {
      const move = game.move({ from, to, promotion: promotion || 'q' });
      if (!move) { socket.emit('error:message', { message: 'Invalid move.' }); return; }
      room.moveHistory.push({ from: move.from, to: move.to, san: move.san, color: move.color, piece: move.piece, captured: move.captured || null, number: Math.ceil(room.moveHistory.length / 2) + 1 });
      switchChessTimer(room);
      const state = getChessGameState(room);
      if (state.status === 'checkmate' || state.status === 'draw') {
        room.status = 'finished'; clearInterval(room.activeTimer);
        let message = state.status === 'checkmate' ? `Checkmate! ${room.players[state.result]?.name || state.result} wins!` : `Draw by ${state.result}!`;
        io.to(room.id).emit('game:over', { reason: state.status, winner: state.result, message });
      }
      io.to(room.id).emit('game:state', state);
      io.to(room.id).emit('game:moved', { from: move.from, to: move.to, san: move.san, piece: move.piece, color: move.color });
    } catch (e) { socket.emit('error:message', { message: 'Invalid move.' }); }
  });

  socket.on('game:resign', ({ roomId }) => {
    const room = chessRooms.get(roomId);
    if (!room || room.status !== 'playing') return;
    const resignColor = room.players.white?.id === socket.id ? 'white' : 'black';
    const winner = resignColor === 'white' ? 'black' : 'white';
    room.status = 'finished'; if (room.activeTimer) clearInterval(room.activeTimer);
    io.to(room.id).emit('game:over', { reason: 'resign', winner, message: `${room.players[winner]?.name || winner} wins by resignation!` });
    io.to(room.id).emit('game:state', getChessGameState(room));
    io.emit('rooms:list', getChessRoomList());
  });

  socket.on('game:draw-offer', ({ roomId }) => {
    const room = chessRooms.get(roomId);
    if (!room || room.status !== 'playing') return;
    const offeringColor = room.players.white?.id === socket.id ? 'white' : 'black';
    const opponentColor = offeringColor === 'white' ? 'black' : 'white';
    const opponentId = room.players[opponentColor]?.id;
    if (opponentId) io.to(opponentId).emit('game:draw-offered', { from: room.players[offeringColor]?.name });
  });

  socket.on('game:draw-accept', ({ roomId }) => {
    const room = chessRooms.get(roomId);
    if (!room || room.status !== 'playing') return;
    room.status = 'finished'; if (room.activeTimer) clearInterval(room.activeTimer);
    io.to(room.id).emit('game:over', { reason: 'draw', winner: null, message: 'Game drawn by agreement!' });
    io.to(room.id).emit('game:state', getChessGameState(room));
    io.emit('rooms:list', getChessRoomList());
  });

  socket.on('chat:message', ({ roomId, message, playerName }) => {
    io.to(roomId).emit('chat:message', { sender: playerName, message, timestamp: Date.now() });
  });

  // WebRTC signaling
  socket.on('voice:offer', ({ roomId, offer }) => { socket.to(roomId).emit('voice:offer', { offer, from: socket.id }); });
  socket.on('voice:answer', ({ roomId, answer }) => { socket.to(roomId).emit('voice:answer', { answer, from: socket.id }); });
  socket.on('voice:ice-candidate', ({ roomId, candidate }) => { socket.to(roomId).emit('voice:ice-candidate', { candidate, from: socket.id }); });
  socket.on('voice:hangup', ({ roomId }) => { socket.to(roomId).emit('voice:hangup', { from: socket.id }); });

  socket.on('rooms:refresh', () => { socket.emit('rooms:list', getChessRoomList()); });

  // ─── SNAKE & LADDER EVENTS ────────────────────────────────────
  socket.on('snl:rooms-refresh', () => { socket.emit('snl:rooms-list', getSnlRoomList()); });

  socket.on('snl:create-room', ({ playerName }) => {
    const roomId = createSnlRoom(socket, playerName || 'Player 1');
    socket.join('snl-' + roomId);
    socket.emit('snl:room-created', { roomId });
    socket.emit('snl:joined', { roomId, playerIndex: 0, ...getSnlState(snlRooms.get(roomId)) });
    io.emit('snl:rooms-list', getSnlRoomList());
  });

  socket.on('snl:join-room', ({ roomId, playerName }) => {
    const room = snlRooms.get(roomId);
    if (!room) { socket.emit('snl:error', { message: 'Room not found.' }); return; }
    if (room.status === 'finished') { socket.emit('snl:error', { message: 'Game has ended.' }); return; }
    if (room.players.length >= 4) { socket.emit('snl:error', { message: 'Room is full (max 4 players).' }); return; }

    const playerIndex = room.players.length;
    room.players.push({ id: socket.id, name: playerName || `Player ${playerIndex + 1}`, color: PLAYER_COLORS[playerIndex] });
    room.positions.push(0);
    snlPlayerRooms.set(socket.id, roomId);
    socket.join('snl-' + roomId);

    socket.emit('snl:joined', { roomId, playerIndex, ...getSnlState(room) });
    io.to('snl-' + roomId).emit('snl:player-joined', { players: room.players.map(p => ({ name: p.name, color: p.color })) });

    // Auto-start when 2+ players
    if (room.players.length >= 2 && room.status === 'waiting') {
      room.status = 'playing';
      io.to('snl-' + roomId).emit('snl:started', getSnlState(room));
    }
    io.emit('snl:rooms-list', getSnlRoomList());
  });

  socket.on('snl:roll-dice', ({ roomId }) => {
    const room = snlRooms.get(roomId);
    if (!room || room.status !== 'playing') return;

    const playerIndex = room.players.findIndex(p => p.id === socket.id);
    if (playerIndex === -1 || playerIndex !== room.currentTurn) {
      socket.emit('snl:error', { message: 'Not your turn!' });
      return;
    }

    const diceValue = Math.floor(Math.random() * 6) + 1;
    const oldPos = room.positions[playerIndex];
    let newPos = oldPos + diceValue;

    // Can't go past 100
    if (newPos > 100) {
      newPos = oldPos;
    }

    let event = 'none';
    let eventDetail = null;
    let finalPos = newPos;

    // Check snakes
    if (SNAKES[newPos]) {
      finalPos = SNAKES[newPos];
      event = 'snake';
      eventDetail = { from: newPos, to: finalPos };
    }
    // Check ladders
    else if (LADDERS[newPos]) {
      finalPos = LADDERS[newPos];
      event = 'ladder';
      eventDetail = { from: newPos, to: finalPos };
    }

    room.positions[playerIndex] = finalPos;

    // Check win
    if (finalPos === 100) {
      room.status = 'finished';
      io.to('snl-' + roomId).emit('snl:dice-rolled', { playerIndex, diceValue, oldPos, newPos, finalPos, event, eventDetail });
      io.to('snl-' + roomId).emit('snl:game-over', {
        winner: playerIndex,
        winnerName: room.players[playerIndex].name,
        message: `${room.players[playerIndex].name} wins! 🎉`
      });
      io.to('snl-' + roomId).emit('snl:state', getSnlState(room));
      io.emit('snl:rooms-list', getSnlRoomList());
      return;
    }

    // Next turn
    room.currentTurn = (room.currentTurn + 1) % room.players.length;

    io.to('snl-' + roomId).emit('snl:dice-rolled', { playerIndex, diceValue, oldPos, newPos, finalPos, event, eventDetail });
    io.to('snl-' + roomId).emit('snl:state', getSnlState(room));
  });

  socket.on('snl:chat', ({ roomId, message, playerName }) => {
    io.to('snl-' + roomId).emit('snl:chat', { sender: playerName, message, timestamp: Date.now() });
  });

  // ─── HIDE & SEEK EVENTS ──────────────────────────────────────
  socket.on('hs:rooms-refresh', () => { socket.emit('hs:rooms-list', getHsRoomList()); });

  socket.on('hs:create-room', ({ playerName }) => {
    const roomId = createHsRoom(socket, playerName || 'Player 1');
    socket.join('hs-' + roomId);
    const room = hsRooms.get(roomId);
    socket.emit('hs:room-created', { roomId });
    socket.emit('hs:joined', { roomId, role: 'hider', map: room.map, players: { hider: room.players.hider.name, seeker: null }, status: room.phase });
    io.emit('hs:rooms-list', getHsRoomList());
  });

  socket.on('hs:join-room', ({ roomId, playerName }) => {
    const room = hsRooms.get(roomId);
    if (!room) { socket.emit('hs:error', { message: 'Room not found.' }); return; }
    if (room.phase !== 'waiting') { socket.emit('hs:error', { message: 'Game already in progress.' }); return; }
    if (room.players.seeker) { socket.emit('hs:error', { message: 'Room is full.' }); return; }

    room.players.seeker = { id: socket.id, name: playerName || 'Player 2', pos: { row: 1, col: 1 } };
    hsPlayerRooms.set(socket.id, roomId);
    socket.join('hs-' + roomId);

    socket.emit('hs:joined', { roomId, role: 'seeker', map: room.map, players: { hider: room.players.hider.name, seeker: room.players.seeker.name }, status: 'hiding' });

    // Start hiding phase
    room.phase = 'hiding';
    room.timeLeft = HS_HIDE_TIME;

    io.to('hs-' + roomId).emit('hs:started', { phase: 'hiding', map: room.map, timer: HS_HIDE_TIME });
    io.to('hs-' + roomId).emit('hs:hiding-phase', { map: room.map, timer: HS_HIDE_TIME });

    // Hiding timer
    room.timer = setInterval(() => {
      room.timeLeft--;
      io.to('hs-' + roomId).emit('hs:timer-update', { timeLeft: room.timeLeft });

      if (room.timeLeft <= 0) {
        clearInterval(room.timer);
        // If hider hasn't placed, place randomly
        if (!room.players.hider.pos) {
          let placed = false;
          while (!placed) {
            const r = Math.floor(Math.random() * HS_MAP_SIZE);
            const c = Math.floor(Math.random() * HS_MAP_SIZE);
            if (room.map[r][c] === 0 && !(r === 1 && c === 1)) {
              room.players.hider.pos = { row: r, col: c };
              placed = true;
            }
          }
        }
        startSeekingPhase(room, roomId);
      }
    }, 1000);

    io.emit('hs:rooms-list', getHsRoomList());
  });

  socket.on('hs:place-hider', ({ roomId, row, col }) => {
    const room = hsRooms.get(roomId);
    if (!room || room.phase !== 'hiding') return;
    if (room.players.hider.id !== socket.id) return;
    if (row < 0 || row >= HS_MAP_SIZE || col < 0 || col >= HS_MAP_SIZE) return;
    if (room.map[row][col] === 1) { socket.emit('hs:error', { message: 'Cannot hide in a wall!' }); return; }
    if (row === 1 && col === 1) { socket.emit('hs:error', { message: 'Too close to seeker start!' }); return; }

    room.players.hider.pos = { row, col };
    socket.emit('hs:hider-placed', {});

    // Immediately start seeking phase
    if (room.timer) clearInterval(room.timer);
    startSeekingPhase(room, roomId);
  });

  function startSeekingPhase(room, roomId) {
    room.phase = 'seeking';
    room.timeLeft = HS_SEEK_TIME;

    const seekerPos = room.players.seeker.pos;
    const visibleCells = getVisibleCells(room.map, seekerPos, HS_VISIBILITY, room.players.hider.pos);

    io.to('hs-' + roomId).emit('hs:seeking-phase', {
      seekerPos,
      timer: HS_SEEK_TIME,
      visibleCells
    });

    room.timer = setInterval(() => {
      room.timeLeft--;
      io.to('hs-' + roomId).emit('hs:timer-update', { timeLeft: room.timeLeft });

      if (room.timeLeft <= 0) {
        clearInterval(room.timer);
        room.phase = 'finished';
        io.to('hs-' + roomId).emit('hs:game-over', {
          winner: 'hider',
          winnerRole: 'hider',
          message: `${room.players.hider.name} wins! Time ran out! 🎉`,
          hiderPos: room.players.hider.pos,
          seekerPos: room.players.seeker.pos
        });
        io.emit('hs:rooms-list', getHsRoomList());
      }
    }, 1000);
  }

  socket.on('hs:move-seeker', ({ roomId, direction }) => {
    const room = hsRooms.get(roomId);
    if (!room || room.phase !== 'seeking') return;
    if (room.players.seeker.id !== socket.id) return;

    const pos = { ...room.players.seeker.pos };
    switch (direction) {
      case 'up': pos.row--; break;
      case 'down': pos.row++; break;
      case 'left': pos.col--; break;
      case 'right': pos.col++; break;
      default: return;
    }

    // Bounds check
    if (pos.row < 0 || pos.row >= HS_MAP_SIZE || pos.col < 0 || pos.col >= HS_MAP_SIZE) return;
    // Wall check
    if (room.map[pos.row][pos.col] === 1) return;

    room.players.seeker.pos = pos;
    const visibleCells = getVisibleCells(room.map, pos, HS_VISIBILITY, room.players.hider.pos);

    // Check if found hider
    const hiderPos = room.players.hider.pos;
    const found = hiderPos && pos.row === hiderPos.row && pos.col === hiderPos.col;

    if (found) {
      clearInterval(room.timer);
      room.phase = 'finished';
      io.to('hs-' + roomId).emit('hs:seeker-moved', { seekerPos: pos, visibleCells, found: true });
      io.to('hs-' + roomId).emit('hs:game-over', {
        winner: 'seeker',
        winnerRole: 'seeker',
        message: `${room.players.seeker.name} found ${room.players.hider.name}! 🔍`,
        hiderPos: room.players.hider.pos,
        seekerPos: pos
      });
      io.emit('hs:rooms-list', getHsRoomList());
    } else {
      io.to('hs-' + roomId).emit('hs:seeker-moved', { seekerPos: pos, visibleCells, found: false });
    }
  });

  socket.on('hs:chat', ({ roomId, message, playerName }) => {
    io.to('hs-' + roomId).emit('hs:chat', { sender: playerName, message, timestamp: Date.now() });
  });

  // ─── DISCONNECT ───────────────────────────────────────────────
  socket.on('disconnect', () => {
    console.log(`Player disconnected: ${socket.id}`);

    // Chess disconnect
    const chessRoomId = chessPlayerRooms.get(socket.id);
    if (chessRoomId) {
      const room = chessRooms.get(chessRoomId);
      if (room) {
        let disconnectedColor = null;
        if (room.players.white?.id === socket.id) disconnectedColor = 'white';
        else if (room.players.black?.id === socket.id) disconnectedColor = 'black';
        if (disconnectedColor && room.status === 'playing') {
          room.status = 'finished'; if (room.activeTimer) clearInterval(room.activeTimer);
          const winner = disconnectedColor === 'white' ? 'black' : 'white';
          io.to(room.id).emit('game:over', { reason: 'disconnect', winner, message: `${room.players[disconnectedColor]?.name} disconnected. ${room.players[winner]?.name || winner} wins!` });
          io.to(room.id).emit('game:state', getChessGameState(room));
        } else if (disconnectedColor && room.status === 'waiting') {
          chessRooms.delete(chessRoomId);
        }
        if (room) room.spectators = room.spectators.filter(s => s.id !== socket.id);
      }
      chessPlayerRooms.delete(socket.id);
      io.emit('rooms:list', getChessRoomList());
    }

    // Snake & Ladder disconnect
    const snlRoomId = snlPlayerRooms.get(socket.id);
    if (snlRoomId) {
      const room = snlRooms.get(snlRoomId);
      if (room && room.status === 'waiting') {
        snlRooms.delete(snlRoomId);
      } else if (room && room.status === 'playing') {
        const pi = room.players.findIndex(p => p.id === socket.id);
        if (pi !== -1) {
          io.to('snl-' + snlRoomId).emit('snl:chat', { sender: 'System', message: `${room.players[pi].name} left the game.` });
          // Remove player and adjust turn
          room.players.splice(pi, 1);
          room.positions.splice(pi, 1);
          if (room.players.length < 2) {
            room.status = 'finished';
            if (room.players.length === 1) {
              io.to('snl-' + snlRoomId).emit('snl:game-over', { winner: 0, winnerName: room.players[0].name, message: `${room.players[0].name} wins (opponent left)!` });
            }
          } else {
            if (room.currentTurn >= room.players.length) room.currentTurn = 0;
          }
          io.to('snl-' + snlRoomId).emit('snl:state', getSnlState(room));
        }
      }
      snlPlayerRooms.delete(socket.id);
      io.emit('snl:rooms-list', getSnlRoomList());
    }

    // Hide & Seek disconnect
    const hsRoomId = hsPlayerRooms.get(socket.id);
    if (hsRoomId) {
      const room = hsRooms.get(hsRoomId);
      if (room) {
        if (room.timer) clearInterval(room.timer);
        let disconnectedRole = null;
        if (room.players.hider?.id === socket.id) disconnectedRole = 'hider';
        else if (room.players.seeker?.id === socket.id) disconnectedRole = 'seeker';
        if (disconnectedRole && (room.phase === 'hiding' || room.phase === 'seeking')) {
          room.phase = 'finished';
          const winner = disconnectedRole === 'hider' ? 'seeker' : 'hider';
          const winnerPlayer = room.players[winner];
          io.to('hs-' + hsRoomId).emit('hs:game-over', {
            winner, winnerRole: winner,
            message: `${winnerPlayer?.name || winner} wins (opponent disconnected)!`,
            hiderPos: room.players.hider?.pos,
            seekerPos: room.players.seeker?.pos
          });
        } else if (room.phase === 'waiting') {
          hsRooms.delete(hsRoomId);
        }
      }
      hsPlayerRooms.delete(socket.id);
      io.emit('hs:rooms-list', getHsRoomList());
    }
  });
});

// Cleanup old rooms every 30 minutes
setInterval(() => {
  const now = Date.now();
  const cleanup = (map) => { map.forEach((room, id) => { if ((room.status === 'finished' || room.phase === 'finished') && now - room.createdAt > 1800000) { if (room.activeTimer) clearInterval(room.activeTimer); if (room.timer) clearInterval(room.timer); map.delete(id); } }); };
  cleanup(chessRooms);
  cleanup(snlRooms);
  cleanup(hsRooms);
}, 1800000);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`🎮 GameVerse server running at http://localhost:${PORT}`);
});
