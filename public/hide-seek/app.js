/* ═══════════════════════════════════════════════════════════════════
   Hide & Seek — Client Application
   ═══════════════════════════════════════════════════════════════════ */

(() => {
  'use strict';

  const GRID_SIZE = 15;

  // ── State ──
  let socket = null;
  let currentRoomId = null;
  let myRole = null; // 'hider' | 'seeker' | null
  let playersInfo = { hider: null, seeker: null };
  let mapData = []; // 2D array: 0 = open, 1 = wall
  let visibleCells = []; // Array of { row, col }
  let seekerPos = { row: 1, col: 1 };
  let hiderPos = null;
  let gamePhase = 'waiting'; // waiting | hiding | seeking | finished
  let playerName = '';
  let hiderPlaced = false;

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

  const hsGrid = $('#hs-grid');
  const myRoleEl = $('#my-role');
  const gamePhaseEl = $('#game-phase');
  const gameTimerEl = $('#game-timer');
  const instructionsList = $('#instructions-list');
  const leaveBtn = $('#leave-btn');
  const statusBannerText = $('#game-status-text');
  const roomCodeText = $('#room-code-text');
  const copyCodeBtn = $('#copy-code-btn');

  const chatMessages = $('#chat-messages');
  const chatInput = $('#chat-input');
  const chatSendBtn = $('#chat-send-btn');

  const gameOverModal = $('#game-over-modal');
  const gameOverIcon = $('#game-over-icon');
  const gameOverTitle = $('#game-over-title');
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

  // ── Update Instructions Sidebar ──
  function updateInstructions() {
    instructionsList.innerHTML = '';
    const addLi = (text) => {
      const li = document.createElement('li');
      li.textContent = text;
      instructionsList.appendChild(li);
    };

    if (gamePhase === 'waiting') {
      addLi('Waiting for the seeker to join...');
      addLi('Share the room code to invite a friend.');
    } else if (gamePhase === 'hiding') {
      if (myRole === 'hider') {
        if (!hiderPlaced) {
          addLi('Click any cell on the grid to hide yourself!');
          addLi('Avoid placing too close to (1,1) where Seeker starts.');
          addLi('Walls are dark textured cells. You cannot hide in walls.');
        } else {
          addLi('You are hidden! Waiting for the timer or Seeker.');
        }
      } else {
        addLi('Hider is placing themselves on the grid...');
        addLi('Prepare your flashlight. The hunt starts soon!');
      }
    } else if (gamePhase === 'seeking') {
      if (myRole === 'seeker') {
        addLi('Find the hider! (👤)');
        addLi('Move using WASD or Arrow Keys.');
        addLi('Or click adjacent cells highlighted in light gold.');
        addLi('Use your limited light field (fog of war) to search.');
      } else {
        addLi('The seeker is searching for you!');
        addLi('You can watch their position (🔦) in real-time.');
        addLi('Hope they do not step on your cell!');
      }
    } else if (gamePhase === 'finished') {
      addLi('Game Over. Click Back to Lobby.');
    }
  }

  // ── Render 15x15 Grid ──
  function renderGrid() {
    hsGrid.innerHTML = '';

    for (let r = 0; r < GRID_SIZE; r++) {
      for (let c = 0; c < GRID_SIZE; c++) {
        const cellType = mapData[r]?.[c] || 0; // 0 = open, 1 = wall
        const cell = document.createElement('div');
        cell.className = 'hs-cell';
        cell.dataset.row = r;
        cell.dataset.col = c;

        if (cellType === 1) {
          cell.classList.add('wall');
        }

        // Seeker start highlight during hide phase
        if (r === 1 && c === 1 && gamePhase === 'hiding') {
          cell.classList.add('seeker-start');
        }

        // Seeker position (always visible to everyone)
        const isSeekerCell = seekerPos && seekerPos.row === r && seekerPos.col === c;
        
        // Hider position - calculated dynamically to prevent cheating
        let isHiderCell = false;
        if (myRole === 'hider') {
          isHiderCell = hiderPos && hiderPos.row === r && hiderPos.col === c;
        } else if (myRole === 'seeker') {
          const matchedCell = visibleCells.find(vc => vc.row === r && vc.col === c);
          isHiderCell = matchedCell && matchedCell.hasHider;
        } else {
          // Finished, spectator, or waiting
          isHiderCell = hiderPos && hiderPos.row === r && hiderPos.col === c;
        }

        // Apply Fog of War rules during seeking phase
        let isCellVisible = true;
        if (gamePhase === 'seeking') {
          // If I am the seeker, apply fog of war
          if (myRole === 'seeker') {
            isCellVisible = visibleCells.some(vc => vc.row === r && vc.col === c);
            if (!isCellVisible) {
              cell.classList.add('foggy');
            } else {
              cell.classList.add('visible');
              if (isSeekerCell) cell.classList.add('light-source');
            }
          } else {
            // Hider sees the entire map clearly
            cell.classList.add('visible');
          }
        } else if (gamePhase === 'hiding' && myRole === 'seeker') {
          // Seeker sees a completely foggy board during hiding
          cell.classList.add('foggy');
        }

        // Seeker avatar
        if (isSeekerCell && gamePhase !== 'hiding') {
          cell.textContent = '🔦';
        }

        // Hider avatar
        if (isHiderCell) {
          if (myRole === 'hider') {
            // Hider always sees themselves
            cell.textContent = hiderPlaced ? '👤' : '❓';
          } else {
            // Seeker or spectator sees hider when in range or game over
            cell.textContent = '👤';
          }
        }

        // Seeker adjacent valid moves highlight
        if (myRole === 'seeker' && gamePhase === 'seeking' && cellType === 0) {
          const rowDiff = Math.abs(seekerPos.row - r);
          const colDiff = Math.abs(seekerPos.col - c);
          if ((rowDiff === 1 && colDiff === 0) || (rowDiff === 0 && colDiff === 1)) {
            cell.classList.add('adjacent-path');
          }
        }

        // Interaction
        cell.addEventListener('click', () => onCellClick(r, c, cellType));
        hsGrid.appendChild(cell);
      }
    }
  }

  function onCellClick(row, col, type) {
    if (type === 1) return; // Wall

    if (gamePhase === 'hiding' && myRole === 'hider' && !hiderPlaced) {
      if (row === 1 && col === 1) {
        showToast('Too close to seeker start!', 'error');
        return;
      }
      hiderPos = { row, col };
      hiderPlaced = true;
      socket.emit('hs:place-hider', { roomId: currentRoomId, row, col });
      renderGrid();
      updateInstructions();
      statusBannerText.textContent = 'Position locked! Waiting for hunt...';
    } else if (gamePhase === 'seeking' && myRole === 'seeker') {
      // Check if adjacent click
      const rowDiff = Math.abs(seekerPos.row - row);
      const colDiff = Math.abs(seekerPos.col - col);
      if ((rowDiff === 1 && colDiff === 0) || (rowDiff === 0 && colDiff === 1)) {
        let dir = '';
        if (row < seekerPos.row) dir = 'up';
        else if (row > seekerPos.row) dir = 'down';
        else if (col < seekerPos.col) dir = 'left';
        else if (col > seekerPos.col) dir = 'right';

        if (dir) socket.emit('hs:move-seeker', { roomId: currentRoomId, direction: dir });
      }
    }
  }

  // ── Keyboard Controls ──
  function handleKeyDown(e) {
    if (gamePhase !== 'seeking' || myRole !== 'seeker') return;

    let dir = '';
    if (e.key === 'ArrowUp' || e.key.toLowerCase() === 'w') dir = 'up';
    else if (e.key === 'ArrowDown' || e.key.toLowerCase() === 's') dir = 'down';
    else if (e.key === 'ArrowLeft' || e.key.toLowerCase() === 'a') dir = 'left';
    else if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'd') dir = 'right';

    if (dir) {
      e.preventDefault();
      socket.emit('hs:move-seeker', { roomId: currentRoomId, direction: dir });
    }
  }

  // ── Render Rooms List ──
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
        <span class="room-item-code">${room.id} (${room.players}/2)</span>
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
    socket.emit('hs:join-room', { roomId, playerName });
  }

  // ── Socket Events ──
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
      socket.emit('hs:rooms-refresh');
    });

    socket.on('hs:rooms-list', (rooms) => {
      renderRoomList(rooms);
    });

    socket.on('hs:room-created', ({ roomId }) => {
      currentRoomId = roomId;
      roomCodeText.textContent = roomId;
      showToast('Room created!', 'success');
    });

    socket.on('hs:joined', ({ roomId, role, map, players, status }) => {
      currentRoomId = roomId;
      myRole = role;
      mapData = map;
      playersInfo = players;
      gamePhase = status;

      roomCodeText.textContent = roomId;
      myRoleEl.textContent = role;
      myRoleEl.className = `role-badge role-${role}`;
      gamePhaseEl.textContent = status === 'waiting' ? 'Waiting' : status;

      showScreen(gameScreen);
      renderGrid();
      updateInstructions();

      if (role === 'hider') {
        addChatMessage(null, 'You are the HIDER. Click a cell to hide!', true);
      } else {
        addChatMessage(null, 'You are the SEEKER. Get ready to hunt!', true);
      }
    });

    socket.on('hs:started', ({ phase, map, timer }) => {
      gamePhase = phase;
      mapData = map;
      gamePhaseEl.textContent = 'Hiding';
      gameTimerEl.textContent = timer;
      hiderPlaced = false;
      hiderPos = null;
      statusBannerText.textContent = myRole === 'hider' ? 'Hide yourself now!' : 'Waiting for hider...';
      renderGrid();
      updateInstructions();
      showToast('Game Started!', 'success');
    });

    socket.on('hs:hiding-phase', ({ map, timer }) => {
      gamePhase = 'hiding';
      gamePhaseEl.textContent = 'Hiding';
      gameTimerEl.textContent = timer;
      renderGrid();
      updateInstructions();
    });

    socket.on('hs:hider-placed', () => {
      hiderPlaced = true;
      showToast('You are safely hidden!', 'success');
      statusBannerText.textContent = 'Waiting for seek phase...';
    });

    socket.on('hs:seeking-phase', ({ seekerPos: spos, timer, visibleCells: vcells }) => {
      gamePhase = 'seeking';
      gamePhaseEl.textContent = 'Seeking';
      gameTimerEl.textContent = timer;
      seekerPos = spos;
      visibleCells = vcells;

      statusBannerText.textContent = 'The Seeker is hunting!';
      renderGrid();
      updateInstructions();
      showToast('Seeking phase started! Hunt is on!', 'warning');
    });

    socket.on('hs:seeker-moved', ({ seekerPos: spos, visibleCells: vcells, found }) => {
      seekerPos = spos;
      visibleCells = vcells;
      renderGrid();
    });

    socket.on('hs:timer-update', ({ timeLeft }) => {
      gameTimerEl.textContent = timeLeft;
    });

    socket.on('hs:game-over', ({ winner, winnerRole, message, hiderPos: hpos, seekerPos: spos }) => {
      gamePhase = 'finished';
      gamePhaseEl.textContent = 'Over';
      hiderPos = hpos;
      seekerPos = spos;

      // Reset timer look
      gameTimerEl.textContent = '00';

      gameOverMessage.textContent = message;
      if (winnerRole === myRole) {
        gameOverTitle.textContent = '🎉 Victory!';
        gameOverIcon.textContent = '🏆';
      } else {
        gameOverTitle.textContent = 'Defeat';
        gameOverIcon.textContent = '💀';
      }

      gameOverModal.classList.remove('hidden');
      renderGrid();
      updateInstructions();
      addChatMessage(null, message, true);
    });

    socket.on('hs:chat', ({ sender, message }) => {
      addChatMessage(sender, message);
    });

    socket.on('hs:error', ({ message }) => {
      showToast(message, 'error');
    });

    socket.on('disconnect', () => {
      showToast('Disconnected from server', 'error');
    });
  }

  // ── Event Listeners ──
  function initEventListeners() {
    createRoomBtn.addEventListener('click', () => {
      playerName = playerNameInput.value.trim() || 'Player';
      socket.emit('hs:create-room', { playerName });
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
      socket.emit('hs:rooms-refresh');
    });

    leaveBtn.addEventListener('click', () => {
      if (gamePhase === 'hiding' || gamePhase === 'seeking') {
        if (!confirm('Leaving now counts as a forfeit. Leave?')) return;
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

    // Keyboard movement
    window.addEventListener('keydown', handleKeyDown);
  }

  function leaveAndReset() {
    currentRoomId = null;
    myRole = null;
    playersInfo = { hider: null, seeker: null };
    mapData = [];
    visibleCells = [];
    seekerPos = { row: 1, col: 1 };
    hiderPos = null;
    gamePhase = 'waiting';
    hiderPlaced = false;
    chatMessages.innerHTML = '';
    statusBannerText.textContent = 'Waiting for players...';
    showScreen(lobbyScreen);
    socket.emit('hs:rooms-refresh');
  }

  function sendChat() {
    const msg = chatInput.value.trim();
    if (!msg || !currentRoomId) return;
    socket.emit('hs:chat', {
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
    renderGrid();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
