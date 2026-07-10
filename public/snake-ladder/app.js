/* ═══════════════════════════════════════════════════════════════════
   Snake & Ladder — Client Application
   ═══════════════════════════════════════════════════════════════════ */

(() => {
  'use strict';

  // Board layout config: Snakes & Ladders lists for decorators
  const SNAKES = { 16: 6, 47: 26, 49: 11, 56: 53, 62: 19, 64: 60, 87: 24, 93: 73, 95: 75, 98: 78 };
  const LADDERS = { 1: 38, 4: 14, 9: 31, 21: 42, 28: 84, 36: 44, 51: 67, 71: 91, 80: 100 };

  // ── State ──
  let socket = null;
  let currentRoomId = null;
  let playerIndex = -1; // My player index (0 to 3)
  let playersList = []; // Array of { name, color }
  let playerPositions = []; // Positions (0 to 100)
  let currentTurn = 0;
  let gameStatus = 'waiting';
  let playerName = '';

  // ── DOM References ──
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => document.querySelectorAll(sel);

  const lobbyScreen = $('#lobby-screen');
  const gameScreen = $('#game-screen');
  const playerNameInput = $('#player-name-input');
  const createRoomBtn = $('#create-room-btn');
  const joinRoomInput = $('#join-room-input');
  const joinRoomBtn = $('#join-room-btn');
  const refreshRoomsBtn = $('#refresh-rooms-btn');
  const roomsList = $('#rooms-list');
  
  const snlBoard = $('#snl-board');
  const playerListEl = $('#player-list');
  const leaveBtn = $('#leave-btn');
  const rollBtn = $('#roll-btn');
  const diceContainer = $('#dice-container');
  const roomCodeText = $('#room-code-text');
  const copyCodeBtn = $('#copy-code-btn');

  const chatMessages = $('#chat-messages');
  const chatInput = $('#chat-input');
  const chatSendBtn = $('#chat-send-btn');

  const gameOverModal = $('#game-over-modal');
  const gameOverMessage = $('#game-over-message');
  const backToLobbyBtn = $('#back-to-lobby-btn');

  // ── Toast Notification ──
  let toastTimeout;
  function showToast(message, type = '') {
    let toast = document.querySelector('.toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.className = 'toast';
      document.body.appendChild(toast);
    }
    clearTimeout(toastTimeout);
    toast.textContent = message;
    toast.className = `toast ${type ? 'toast-' + type : ''}`;
    requestAnimationFrame(() => toast.classList.add('show'));
    toastTimeout = setTimeout(() => toast.classList.remove('show'), 3000);
  }

  function showScreen(screen) {
    lobbyScreen.classList.remove('active');
    gameScreen.classList.remove('active');
    screen.classList.add('active');
  }

  // ── Render 10x10 Snaking Board ──
  function initBoard() {
    snlBoard.innerHTML = '';
    // Build row by row, from top (rank 10, squares 100-91) to bottom (rank 1, squares 1-10)
    for (let r = 9; r >= 0; r--) {
      for (let c = 0; c < 10; c++) {
        // Compute square number based on snaking layout
        let squareNum;
        if (r % 2 === 1) {
          // Odd rows: right-to-left
          squareNum = (r * 10) + (10 - c);
        } else {
          // Even rows: left-to-right
          squareNum = (r * 10) + (c + 1);
        }

        const sq = document.createElement('div');
        const isEven = (r + c) % 2 === 0;
        sq.className = `snl-square ${isEven ? 'snl-square-even' : 'snl-square-odd'}`;
        sq.dataset.square = squareNum;

        // Label
        const numLabel = document.createElement('span');
        numLabel.className = 'square-number';
        numLabel.textContent = squareNum;
        sq.appendChild(numLabel);

        // Tokens container inside
        const tokensContainer = document.createElement('div');
        tokensContainer.className = 'tokens-container';
        tokensContainer.id = `tokens-${squareNum}`;
        sq.appendChild(tokensContainer);

        // Snakes / Ladders Deco
        if (SNAKES[squareNum]) {
          sq.classList.add('has-snake-head');
          const deco = document.createElement('span');
          deco.className = 'snl-deco';
          deco.textContent = '🐍';
          deco.title = `Snake slides down to ${SNAKES[squareNum]}`;
          sq.appendChild(deco);
        } else if (LADDERS[squareNum]) {
          sq.classList.add('has-ladder-base');
          const deco = document.createElement('span');
          deco.className = 'snl-deco';
          deco.textContent = '🪜';
          deco.title = `Ladder climbs up to ${LADDERS[squareNum]}`;
          sq.appendChild(deco);
        }

        snlBoard.appendChild(sq);
      }
    }
  }

  // ── Render Player Tokens on Board ──
  function renderTokens() {
    // Clear all token containers
    const containers = snlBoard.querySelectorAll('.tokens-container');
    containers.forEach(c => c.innerHTML = '');

    // Place tokens
    playerPositions.forEach((pos, idx) => {
      if (pos > 0 && pos <= 100) {
        const container = $(`#tokens-${pos}`);
        if (container) {
          const player = playersList[idx];
          const token = document.createElement('div');
          token.className = 'player-token';
          token.style.backgroundColor = player.color;
          // Show initials
          token.textContent = player.name ? player.name.slice(0, 2).toUpperCase() : `P${idx + 1}`;
          token.title = player.name || `Player ${idx + 1}`;
          container.appendChild(token);
        }
      }
    });
  }

  // ── Render Sidebar Player List ──
  function renderPlayerList() {
    playerListEl.innerHTML = '';
    playersList.forEach((p, idx) => {
      const item = document.createElement('div');
      item.className = 'player-list-item';
      if (gameStatus === 'playing' && idx === currentTurn) {
        item.classList.add('active-turn');
      }

      const dot = document.createElement('div');
      dot.className = 'player-dot';
      dot.style.backgroundColor = p.color;

      const info = document.createElement('div');
      info.className = 'player-list-info';

      const name = document.createElement('span');
      name.className = 'player-list-name';
      name.textContent = p.name + (idx === playerIndex ? ' (You)' : '');

      const pos = document.createElement('div');
      pos.className = 'player-list-pos';
      pos.textContent = `Position: ${playerPositions[idx] || 0}`;

      info.appendChild(name);
      info.appendChild(pos);
      item.appendChild(dot);
      item.appendChild(info);
      playerListEl.appendChild(item);
    });
  }

  // ── Render Dice Face ──
  function renderDice(val) {
    // Reset classes
    diceContainer.className = 'dice-face';
    // Clear existing children except dots structure (just reload them)
    diceContainer.innerHTML = Array(9).fill('<span class="dot"></span>').join('');
    // Apply layout class
    diceContainer.classList.add(`dice-${val}`);
  }

  // ── Rooms List ──
  function renderRoomList(rooms) {
    roomsList.innerHTML = '';
    const waitingRooms = rooms.filter(r => r.status === 'waiting');

    if (waitingRooms.length === 0) {
      const li = document.createElement('li');
      li.className = 'room-empty';
      li.textContent = 'No open rooms. Create one!';
      roomsList.appendChild(li);
      return;
    }

    for (const room of waitingRooms) {
      const li = document.createElement('li');
      li.className = 'room-item';
      li.innerHTML = `
        <span class="room-item-host">${escapeHtml(room.host)}'s Room</span>
        <span class="room-item-code">${room.id} (${room.players}/${room.maxPlayers})</span>
      `;
      li.addEventListener('click', () => {
        joinRoomInput.value = room.id;
        joinRoom(room.id);
      });
      roomsList.appendChild(li);
    }
  }

  function joinRoom(roomId) {
    playerName = playerNameInput.value.trim() || 'Player';
    socket.emit('snl:join-room', { roomId, playerName });
  }

  // ── Socket Connection & Events ──
  function initSocket() {
    let savedUrl = localStorage.getItem('gameverse_server_url') || '';
    
    // Auto-detect default if empty
    if (!savedUrl) {
      const isLocal = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
      savedUrl = isLocal ? '' : 'http://localhost:3000';
    }

    // Set input value
    const serverUrlInput = $('#server-url-input');
    if (serverUrlInput) {
      serverUrlInput.value = savedUrl;
      serverUrlInput.addEventListener('change', () => {
        const val = serverUrlInput.value.trim();
        localStorage.setItem('gameverse_server_url', val);
        showToast('Server URL saved! Reloading page...', 'success');
        setTimeout(() => window.location.reload(), 1500);
      });
    }

    socket = io(savedUrl);

    socket.on('connect', () => {
      socket.emit('snl:rooms-refresh');
    });

    socket.on('snl:rooms-list', (rooms) => {
      renderRoomList(rooms);
    });

    socket.on('snl:room-created', ({ roomId }) => {
      currentRoomId = roomId;
      roomCodeText.textContent = roomId;
      showToast('Room created!', 'success');
    });

    socket.on('snl:joined', ({ roomId, playerIndex: idx, positions, currentTurn: turn, players, status }) => {
      currentRoomId = roomId;
      playerIndex = idx;
      playerPositions = positions;
      currentTurn = turn;
      playersList = players;
      gameStatus = status;

      roomCodeText.textContent = roomId;
      showScreen(gameScreen);
      initBoard();
      renderTokens();
      renderPlayerList();

      addChatMessage(null, `You joined the game. Player ${playerIndex + 1}!`, true);
      
      if (status === 'waiting') {
        addChatMessage(null, 'Waiting for other players to join...', true);
      }
    });

    socket.on('snl:player-joined', ({ players }) => {
      playersList = players;
      playerPositions.push(0);
      renderPlayerList();
      showToast('A new player joined!', 'success');
    });

    socket.on('snl:started', (state) => {
      gameStatus = state.status;
      playerPositions = state.positions;
      currentTurn = state.currentTurn;
      renderPlayerList();
      renderTokens();
      updateRollButton();
      addChatMessage(null, 'The game has started!', true);
    });

    socket.on('snl:dice-rolled', ({ playerIndex: idx, diceValue, oldPos, newPos, finalPos, event, eventDetail }) => {
      // Dice roll animation
      diceContainer.classList.add('rolling');
      rollBtn.disabled = true;

      setTimeout(() => {
        diceContainer.classList.remove('rolling');
        renderDice(diceValue);

        // Update positions
        playerPositions[idx] = finalPos;
        renderTokens();
        renderPlayerList();

        const name = playersList[idx].name;
        let actionMsg = `${name} rolled a ${diceValue} (moves to ${newPos})`;
        if (event === 'snake') {
          actionMsg += ` 🐍 Oops! Snake bit them down to ${finalPos}!`;
          showToast(`${name} got bitten by a snake! 🐍`, 'error');
        } else if (event === 'ladder') {
          actionMsg += ` 🪜 Awesome! Climbed a ladder to ${finalPos}!`;
          showToast(`${name} climbed a ladder! 🪜`, 'success');
        }
        addChatMessage(null, actionMsg, true);

        // Turn switch occurs in snl:state update or locally
      }, 600);
    });

    socket.on('snl:state', (state) => {
      // Delayed update to allow dice animation to finish
      setTimeout(() => {
        playerPositions = state.positions;
        currentTurn = state.currentTurn;
        gameStatus = state.status;
        renderPlayerList();
        renderTokens();
        updateRollButton();
      }, 700);
    });

    socket.on('snl:game-over', ({ winner, winnerName, message }) => {
      setTimeout(() => {
        gameStatus = 'finished';
        gameOverMessage.textContent = message;
        gameOverModal.classList.remove('hidden');
        addChatMessage(null, `Game Over! ${winnerName} won!`, true);
      }, 700);
    });

    socket.on('snl:chat', ({ sender, message }) => {
      addChatMessage(sender, message);
    });

    socket.on('snl:error', ({ message }) => {
      showToast(message, 'error');
    });

    socket.on('disconnect', () => {
      showToast('Disconnected from server', 'error');
    });
  }

  function updateRollButton() {
    if (gameStatus === 'playing' && currentTurn === playerIndex) {
      rollBtn.disabled = false;
      showToast('Your turn to roll!', 'success');
    } else {
      rollBtn.disabled = true;
    }
  }

  // ── Event Listeners ──
  function initEventListeners() {
    createRoomBtn.addEventListener('click', () => {
      playerName = playerNameInput.value.trim() || 'Player';
      socket.emit('snl:create-room', { playerName });
    });

    joinRoomBtn.addEventListener('click', () => {
      const roomId = joinRoomInput.value.trim().toUpperCase();
      if (!roomId) {
        showToast('Enter a room code', 'error');
        return;
      }
      joinRoom(roomId);
    });

    joinRoomInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') joinRoomBtn.click();
    });

    playerNameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') createRoomBtn.click();
    });

    refreshRoomsBtn.addEventListener('click', () => {
      socket.emit('snl:rooms-refresh');
    });

    rollBtn.addEventListener('click', () => {
      if (gameStatus !== 'playing' || currentTurn !== playerIndex) return;
      socket.emit('snl:roll-dice', { roomId: currentRoomId });
      rollBtn.disabled = true;
    });

    leaveBtn.addEventListener('click', () => {
      if (gameStatus === 'playing') {
        if (!confirm('Are you sure you want to leave the game?')) return;
      }
      leaveAndReset();
    });

    backToLobbyBtn.addEventListener('click', () => {
      gameOverModal.classList.add('hidden');
      leaveAndReset();
    });

    copyCodeBtn.addEventListener('click', () => {
      navigator.clipboard.writeText(currentRoomId).then(() => {
        showToast('Room code copied!', 'success');
      });
    });

    // Chat
    chatSendBtn.addEventListener('click', sendChat);
    chatInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') sendChat();
    });
  }

  function leaveAndReset() {
    currentRoomId = null;
    playerIndex = -1;
    playersList = [];
    playerPositions = [];
    currentTurn = 0;
    gameStatus = 'waiting';
    chatMessages.innerHTML = '';
    showScreen(lobbyScreen);
    socket.emit('snl:rooms-refresh');
  }

  function sendChat() {
    const msg = chatInput.value.trim();
    if (!msg || !currentRoomId) return;
    socket.emit('snl:chat', {
      roomId: currentRoomId,
      message: msg,
      playerName: playerName || 'Player'
    });
    chatInput.value = '';
  }

  function addChatMessage(sender, text, isSystem = false) {
    const msg = document.createElement('div');
    msg.className = 'chat-msg';
    if (isSystem) {
      msg.classList.add('chat-msg-system');
      msg.textContent = text;
    } else {
      msg.innerHTML = `<span class="chat-msg-sender">${escapeHtml(sender)}: </span><span class="chat-msg-text">${escapeHtml(text)}</span>`;
    }
    chatMessages.appendChild(msg);
    chatMessages.scrollTop = chatMessages.scrollHeight;
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  function init() {
    initSocket();
    initEventListeners();
    initBoard();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
