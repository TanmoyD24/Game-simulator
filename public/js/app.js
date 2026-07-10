/* ═══════════════════════════════════════════════════════════════════
   ChessMaster — Client Application
   ═══════════════════════════════════════════════════════════════════ */

(() => {
  'use strict';

  // ── Piece Unicode Maps ───────────────────────────────────────────
  const PIECE_UNICODE = {
    wk: '♔', wq: '♕', wr: '♖', wb: '♗', wn: '♘', wp: '♙',
    bk: '♚', bq: '♛', br: '♜', bb: '♝', bn: '♞', bp: '♟'
  };

  const PIECE_NAMES = {
    k: 'King', q: 'Queen', r: 'Rook', b: 'Bishop', n: 'Knight', p: 'Pawn'
  };

  // ── State ────────────────────────────────────────────────────────
  let socket = null;
  let myColor = null;       // 'white' | 'black' | null (spectator)
  let currentRoomId = null;
  let playerName = '';
  let boardFlipped = false;
  let selectedSquare = null;
  let legalMoves = [];
  let currentFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  let lastMove = null;
  let gameActive = false;
  let pendingPromotion = null;
  let moveHistory = [];

  // ── DOM References ───────────────────────────────────────────────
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
  const chessBoard = $('#chess-board');
  const boardFiles = $('#board-files');
  const boardRanks = $('#board-ranks');
  const moveHistoryEl = $('#move-history');
  const opponentName = $('#opponent-name');
  const opponentTimer = $('#opponent-timer');
  const opponentCaptured = $('#opponent-captured');
  const opponentColorLabel = $('#opponent-color-label');
  const opponentAvatar = $('#opponent-avatar');
  const myNameEl = $('#my-name');
  const myTimer = $('#my-timer');
  const myCaptured = $('#my-captured');
  const myColorLabel = $('#my-color-label');
  const myAvatar = $('#my-avatar');
  const roomCodeText = $('#room-code-text');
  const statusBanner = $('#game-status-banner');
  const statusText = $('#game-status-text');
  const resignBtn = $('#resign-btn');
  const drawBtn = $('#draw-btn');
  const flipBtn = $('#flip-btn');
  const leaveBtn = $('#leave-btn');
  const copyCodeBtn = $('#copy-code-btn');
  const chatMessages = $('#chat-messages');
  const chatInput = $('#chat-input');
  const chatSendBtn = $('#chat-send-btn');

  // Modals
  const drawOfferModal = $('#draw-offer-modal');
  const drawOfferText = $('#draw-offer-text');
  const acceptDrawBtn = $('#accept-draw-btn');
  const declineDrawBtn = $('#decline-draw-btn');
  const promotionModal = $('#promotion-modal');
  const promotionChoices = $('#promotion-choices');
  const gameOverModal = $('#game-over-modal');
  const gameOverIcon = $('#game-over-icon');
  const gameOverTitle = $('#game-over-title');
  const gameOverMessage = $('#game-over-message');
  const backToLobbyBtn = $('#back-to-lobby-btn');

  // ── Toast Notification ───────────────────────────────────────────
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

  // ── Screen Management ────────────────────────────────────────────
  function showScreen(screen) {
    lobbyScreen.classList.remove('active');
    gameScreen.classList.remove('active');
    screen.classList.add('active');
  }

  // ── FEN Parsing ──────────────────────────────────────────────────
  function parseFen(fen) {
    const board = [];
    const rows = fen.split(' ')[0].split('/');
    for (const row of rows) {
      const boardRow = [];
      for (const ch of row) {
        if (/\d/.test(ch)) {
          for (let i = 0; i < parseInt(ch); i++) boardRow.push(null);
        } else {
          const color = ch === ch.toUpperCase() ? 'w' : 'b';
          boardRow.push({ type: ch.toLowerCase(), color });
        }
      }
      board.push(boardRow);
    }
    return board;
  }

  function getTurn(fen) {
    return fen.split(' ')[1] || 'w';
  }

  // ── Legal Moves (client-side, using server validation) ───────────
  // We'll compute pseudo-legal squares from piece type for UI hints,
  // but actual validation is server-side. We track legal moves from
  // the chess.js data sent by server.
  // For simplicity, we'll request legal moves when a piece is selected.

  function getSquareName(row, col) {
    const file = String.fromCharCode(97 + col);
    const rank = 8 - row;
    return `${file}${rank}`;
  }

  function parseSquareName(sq) {
    const col = sq.charCodeAt(0) - 97;
    const row = 8 - parseInt(sq[1]);
    return { row, col };
  }

  // ── Board Rendering ──────────────────────────────────────────────
  function renderBoard(fen) {
    currentFen = fen;
    const board = parseFen(fen);
    const turn = getTurn(fen);
    chessBoard.innerHTML = '';

    for (let displayRow = 0; displayRow < 8; displayRow++) {
      for (let displayCol = 0; displayCol < 8; displayCol++) {
        const actualRow = boardFlipped ? 7 - displayRow : displayRow;
        const actualCol = boardFlipped ? 7 - displayCol : displayCol;
        const piece = board[actualRow][actualCol];
        const squareName = getSquareName(actualRow, actualCol);
        const isLight = (actualRow + actualCol) % 2 === 0;

        const sq = document.createElement('div');
        sq.className = `square ${isLight ? 'square-light' : 'square-dark'}`;
        sq.dataset.square = squareName;
        sq.dataset.row = actualRow;
        sq.dataset.col = actualCol;

        // Last move highlight
        if (lastMove && (squareName === lastMove.from || squareName === lastMove.to)) {
          sq.classList.add('last-move');
        }

        // Selected square
        if (selectedSquare === squareName) {
          sq.classList.add('selected');
        }

        // King in check
        if (piece && piece.type === 'k' && piece.color === turn) {
          // Check if king is in check by examining FEN context
          // We'll set this from the game state
        }

        // Piece
        if (piece) {
          const pieceEl = document.createElement('span');
          pieceEl.className = 'piece';
          pieceEl.textContent = PIECE_UNICODE[`${piece.color}${piece.type}`];
          sq.appendChild(pieceEl);
        }

        // Legal move dots
        if (selectedSquare && legalMoves.includes(squareName)) {
          if (piece) {
            const captureRing = document.createElement('div');
            captureRing.className = 'legal-capture';
            sq.appendChild(captureRing);
          } else {
            const dot = document.createElement('div');
            dot.className = 'legal-dot';
            sq.appendChild(dot);
          }
        }

        sq.addEventListener('click', () => onSquareClick(squareName, piece));
        chessBoard.appendChild(sq);
      }
    }
  }

  function renderCoordinates() {
    boardFiles.innerHTML = '';
    boardRanks.innerHTML = '';

    const files = boardFlipped ? 'hgfedcba' : 'abcdefgh';
    const ranks = boardFlipped ? '12345678' : '87654321';

    for (const f of files) {
      const span = document.createElement('span');
      span.textContent = f;
      boardFiles.appendChild(span);
    }
    for (const r of ranks) {
      const span = document.createElement('span');
      span.textContent = r;
      boardRanks.appendChild(span);
    }
  }

  function highlightCheck(fen, isCheck) {
    if (!isCheck) return;
    const turn = getTurn(fen);
    const squares = chessBoard.querySelectorAll('.square');
    squares.forEach(sq => {
      const piece = sq.querySelector('.piece');
      if (!piece) return;
      const board = parseFen(fen);
      const row = parseInt(sq.dataset.row);
      const col = parseInt(sq.dataset.col);
      const p = board[row][col];
      if (p && p.type === 'k' && p.color === turn) {
        sq.classList.add('in-check');
      }
    });
  }

  // ── Square Click Logic ───────────────────────────────────────────
  function onSquareClick(squareName, piece) {
    if (!gameActive || !myColor) return;

    const turn = getTurn(currentFen);
    const myTurn = (myColor === 'white' && turn === 'w') || (myColor === 'black' && turn === 'b');

    if (!myTurn) {
      if (!selectedSquare) showToast('Not your turn!', 'error');
      return;
    }

    // If we have a selected piece and click a legal move target
    if (selectedSquare && legalMoves.includes(squareName)) {
      // Check for pawn promotion
      const board = parseFen(currentFen);
      const { row: fromRow, col: fromCol } = parseSquareName(selectedSquare);
      const fromPiece = board[fromRow][fromCol];
      const { row: toRow } = parseSquareName(squareName);

      if (fromPiece && fromPiece.type === 'p' && (toRow === 0 || toRow === 7)) {
        // Show promotion dialog
        pendingPromotion = { from: selectedSquare, to: squareName };
        showPromotionModal(fromPiece.color);
        return;
      }

      makeMove(selectedSquare, squareName);
      return;
    }

    // If clicking own piece, select it
    if (piece && ((myColor === 'white' && piece.color === 'w') || (myColor === 'black' && piece.color === 'b'))) {
      selectedSquare = squareName;
      // Request legal moves from server or compute locally
      computeLegalMoves(squareName);
      renderBoard(currentFen);
      return;
    }

    // Deselect
    selectedSquare = null;
    legalMoves = [];
    renderBoard(currentFen);
  }

  function computeLegalMoves(from) {
    // Parse FEN and compute legal moves client-side for UI responsiveness
    // We use a simplified approach - the server validates the actual move
    legalMoves = [];
    const board = parseFen(currentFen);
    const { row, col } = parseSquareName(from);
    const piece = board[row][col];
    if (!piece) return;

    const myC = piece.color;
    const enemyC = myC === 'w' ? 'b' : 'w';

    // Generate pseudo-legal moves based on piece type
    const addIfValid = (r, c) => {
      if (r < 0 || r > 7 || c < 0 || c > 7) return false;
      const target = board[r][c];
      if (target && target.color === myC) return false;
      legalMoves.push(getSquareName(r, c));
      return !target; // can continue sliding if no piece
    };

    switch (piece.type) {
      case 'p': {
        const dir = myC === 'w' ? -1 : 1;
        const startRow = myC === 'w' ? 6 : 1;
        // Forward
        if (!board[row + dir]?.[col]) {
          legalMoves.push(getSquareName(row + dir, col));
          if (row === startRow && !board[row + 2 * dir]?.[col]) {
            legalMoves.push(getSquareName(row + 2 * dir, col));
          }
        }
        // Captures (including en passant possibility)
        for (const dc of [-1, 1]) {
          const nr = row + dir;
          const nc = col + dc;
          if (nr >= 0 && nr <= 7 && nc >= 0 && nc <= 7) {
            const target = board[nr][nc];
            if (target && target.color === enemyC) {
              legalMoves.push(getSquareName(nr, nc));
            }
            // En passant — check FEN en passant square
            const fenParts = currentFen.split(' ');
            const epSquare = fenParts[3];
            if (epSquare !== '-' && getSquareName(nr, nc) === epSquare) {
              legalMoves.push(epSquare);
            }
          }
        }
        break;
      }
      case 'n': {
        const knightMoves = [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]];
        for (const [dr, dc] of knightMoves) addIfValid(row + dr, col + dc);
        break;
      }
      case 'b': {
        for (const [dr, dc] of [[-1,-1],[-1,1],[1,-1],[1,1]]) {
          for (let i = 1; i < 8; i++) {
            if (!addIfValid(row + dr * i, col + dc * i)) break;
          }
        }
        break;
      }
      case 'r': {
        for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) {
          for (let i = 1; i < 8; i++) {
            if (!addIfValid(row + dr * i, col + dc * i)) break;
          }
        }
        break;
      }
      case 'q': {
        for (const [dr, dc] of [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]]) {
          for (let i = 1; i < 8; i++) {
            if (!addIfValid(row + dr * i, col + dc * i)) break;
          }
        }
        break;
      }
      case 'k': {
        for (const [dr, dc] of [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]]) {
          addIfValid(row + dr, col + dc);
        }
        // Castling hints
        const fenParts = currentFen.split(' ');
        const castling = fenParts[2] || '';
        const kingRow = myC === 'w' ? 7 : 0;
        if (row === kingRow && col === 4) {
          if (myC === 'w') {
            if (castling.includes('K') && !board[7][5] && !board[7][6]) legalMoves.push('g1');
            if (castling.includes('Q') && !board[7][3] && !board[7][2] && !board[7][1]) legalMoves.push('c1');
          } else {
            if (castling.includes('k') && !board[0][5] && !board[0][6]) legalMoves.push('g8');
            if (castling.includes('q') && !board[0][3] && !board[0][2] && !board[0][1]) legalMoves.push('c8');
          }
        }
        break;
      }
    }
  }

  function makeMove(from, to, promotion) {
    socket.emit('game:move', {
      roomId: currentRoomId,
      from,
      to,
      promotion: promotion || undefined
    });
    selectedSquare = null;
    legalMoves = [];
  }

  // ── Promotion Modal ──────────────────────────────────────────────
  function showPromotionModal(color) {
    promotionChoices.innerHTML = '';
    const pieces = ['q', 'r', 'b', 'n'];
    for (const p of pieces) {
      const btn = document.createElement('div');
      btn.className = 'promotion-choice';
      btn.textContent = PIECE_UNICODE[`${color}${p}`];
      btn.title = PIECE_NAMES[p];
      btn.addEventListener('click', () => {
        promotionModal.classList.add('hidden');
        if (pendingPromotion) {
          makeMove(pendingPromotion.from, pendingPromotion.to, p);
          pendingPromotion = null;
        }
      });
      promotionChoices.appendChild(btn);
    }
    promotionModal.classList.remove('hidden');
  }

  // ── Move History Rendering ───────────────────────────────────────
  function renderMoveHistory(moves) {
    moveHistory = moves;
    moveHistoryEl.innerHTML = '';

    for (let i = 0; i < moves.length; i += 2) {
      const rowEl = document.createElement('div');
      rowEl.className = 'move-row';

      const numEl = document.createElement('span');
      numEl.className = 'move-number';
      numEl.textContent = `${Math.floor(i / 2) + 1}.`;
      rowEl.appendChild(numEl);

      const whiteEl = document.createElement('span');
      whiteEl.className = 'move-white';
      whiteEl.textContent = moves[i]?.san || '';
      if (i === moves.length - 1) whiteEl.classList.add('move-latest');
      rowEl.appendChild(whiteEl);

      if (moves[i + 1]) {
        const blackEl = document.createElement('span');
        blackEl.className = 'move-black';
        blackEl.textContent = moves[i + 1].san;
        if (i + 1 === moves.length - 1) blackEl.classList.add('move-latest');
        rowEl.appendChild(blackEl);
      }

      moveHistoryEl.appendChild(rowEl);
    }

    moveHistoryEl.scrollTop = moveHistoryEl.scrollHeight;
  }

  // ── Captured Pieces ──────────────────────────────────────────────
  function computeCaptured(moves) {
    const captured = { w: [], b: [] };
    for (const move of moves) {
      if (move.captured) {
        // The captured piece belongs to the opposite color of the mover
        const capturedColor = move.color === 'w' ? 'b' : 'w';
        captured[capturedColor].push(move.captured);
      }
    }
    return captured;
  }

  function renderCaptured(moves) {
    const captured = computeCaptured(moves);
    const pieceOrder = ['q', 'r', 'b', 'n', 'p'];

    const formatPieces = (pieces, color) => {
      const sorted = pieces.sort((a, b) => pieceOrder.indexOf(a) - pieceOrder.indexOf(b));
      return sorted.map(p => PIECE_UNICODE[`${color}${p}`]).join(' ');
    };

    if (myColor === 'white' || (!myColor && !boardFlipped)) {
      // My captured = black pieces I captured
      myCaptured.textContent = formatPieces(captured.b, 'b');
      opponentCaptured.textContent = formatPieces(captured.w, 'w');
    } else {
      myCaptured.textContent = formatPieces(captured.w, 'w');
      opponentCaptured.textContent = formatPieces(captured.b, 'b');
    }
  }

  // ── Timer Display ────────────────────────────────────────────────
  function formatTime(ms) {
    const totalSeconds = Math.max(0, Math.floor(ms / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes}:${seconds.toString().padStart(2, '0')}`;
  }

  function updateTimers(whiteTime, blackTime, turn) {
    const isWhiteBottom = myColor === 'white' || (!myColor && !boardFlipped);

    const bottomTime = isWhiteBottom ? whiteTime : blackTime;
    const topTime = isWhiteBottom ? blackTime : whiteTime;
    const bottomColor = isWhiteBottom ? 'w' : 'b';
    const topColor = isWhiteBottom ? 'b' : 'w';

    myTimer.textContent = formatTime(bottomTime);
    opponentTimer.textContent = formatTime(topTime);

    // Active timer styling
    myTimer.classList.toggle('active', turn === bottomColor);
    opponentTimer.classList.toggle('active', turn === topColor);
    myTimer.classList.toggle('low-time', bottomTime < 60000 && turn === bottomColor);
    opponentTimer.classList.toggle('low-time', topTime < 60000 && turn === topColor);
  }

  // ── Player Info ──────────────────────────────────────────────────
  function updatePlayerInfo(state) {
    const isWhiteBottom = myColor === 'white' || (!myColor && !boardFlipped);

    if (isWhiteBottom) {
      myNameEl.textContent = state.players.white || playerName;
      myColorLabel.textContent = 'White';
      myAvatar.textContent = '♔';
      opponentName.textContent = state.players.black || 'Waiting...';
      opponentColorLabel.textContent = 'Black';
      opponentAvatar.textContent = '♚';
    } else {
      myNameEl.textContent = state.players.black || playerName;
      myColorLabel.textContent = 'Black';
      myAvatar.textContent = '♚';
      opponentName.textContent = state.players.white || 'Waiting...';
      opponentColorLabel.textContent = 'White';
      opponentAvatar.textContent = '♔';
    }
  }

  // ── Status Banner ────────────────────────────────────────────────
  function showStatus(text) {
    statusText.textContent = text;
    statusBanner.classList.remove('hidden');
    setTimeout(() => statusBanner.classList.add('hidden'), 3000);
  }

  // ── Chat ─────────────────────────────────────────────────────────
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

  // ── Room List ────────────────────────────────────────────────────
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
        <div class="room-item-info">
          <span class="room-item-host">${escapeHtml(room.host)}'s Room</span>
          <span class="room-item-meta">${room.players}/2 players</span>
        </div>
        <span class="room-item-code">${room.id}</span>
      `;
      li.addEventListener('click', () => {
        joinRoomInput.value = room.id;
        joinRoom(room.id);
      });
      roomsList.appendChild(li);
    }
  }

  // ── Game State Handler ───────────────────────────────────────────
  function handleGameState(state) {
    currentFen = state.fen;

    // Track last move
    if (state.moveHistory.length > 0) {
      const latest = state.moveHistory[state.moveHistory.length - 1];
      lastMove = { from: latest.from, to: latest.to };
    } else {
      lastMove = null;
    }

    renderBoard(state.fen);
    renderMoveHistory(state.moveHistory);
    renderCaptured(state.moveHistory);
    updatePlayerInfo(state);
    updateTimers(state.timestamps.white, state.timestamps.black, state.turn);

    // Check status
    if (state.status === 'check') {
      highlightCheck(state.fen, true);
      showStatus('Check!');
    }

    gameActive = state.roomStatus === 'playing';
  }

  // ── Join Room ────────────────────────────────────────────────────
  function joinRoom(roomId) {
    playerName = playerNameInput.value.trim() || 'Player';
    socket.emit('room:join', { roomId, playerName });
  }

  // ── Socket Connection & Events ───────────────────────────────────
  function initSocket() {
    socket = io();

    socket.on('connect', () => {
      console.log('Connected to server');
    });

    // Room list
    socket.on('rooms:list', (rooms) => {
      renderRoomList(rooms);
    });

    // Room created
    socket.on('room:created', ({ roomId }) => {
      currentRoomId = roomId;
      showToast(`Room ${roomId} created!`, 'success');
    });

    // Joined game as player
    socket.on('game:joined', ({ color, roomId, ...state }) => {
      myColor = color;
      currentRoomId = roomId;
      boardFlipped = color === 'black';
      gameActive = state.roomStatus === 'playing';

      roomCodeText.textContent = roomId;
      showScreen(gameScreen);
      renderCoordinates();
      handleGameState(state);
      addChatMessage(null, `You joined as ${color}`, true);

      if (state.roomStatus === 'waiting') {
        showStatus('Waiting for opponent...');
        addChatMessage(null, 'Waiting for an opponent to join...', true);
      }
    });

    // Spectating
    socket.on('game:spectating', ({ roomId, ...state }) => {
      myColor = null;
      currentRoomId = roomId;
      gameActive = state.roomStatus === 'playing';

      roomCodeText.textContent = roomId;
      showScreen(gameScreen);
      renderCoordinates();
      handleGameState(state);
      addChatMessage(null, 'You are spectating this game', true);
      showToast('Spectating game', 'success');
    });

    // Game started
    socket.on('game:started', (state) => {
      gameActive = true;
      handleGameState(state);
      showStatus('Game started!');
      addChatMessage(null, 'Game started! Good luck!', true);
    });

    // Game state update
    socket.on('game:state', (state) => {
      handleGameState(state);
    });

    // Move made
    socket.on('game:moved', ({ from, to, san, piece, color }) => {
      // Sound or visual feedback could go here
      selectedSquare = null;
      legalMoves = [];
    });

    // Timer update
    socket.on('game:timer', ({ white, black }) => {
      const turn = getTurn(currentFen);
      updateTimers(white, black, turn);
    });

    // Game over
    socket.on('game:over', ({ reason, winner, message }) => {
      gameActive = false;
      gameOverMessage.textContent = message;

      if (winner && myColor === winner) {
        gameOverTitle.textContent = '🎉 Victory!';
        gameOverIcon.textContent = '👑';
      } else if (winner && myColor && myColor !== winner) {
        gameOverTitle.textContent = 'Defeat';
        gameOverIcon.textContent = '💀';
      } else if (!winner) {
        gameOverTitle.textContent = 'Draw';
        gameOverIcon.textContent = '🤝';
      } else {
        gameOverTitle.textContent = 'Game Over';
        gameOverIcon.textContent = '♔';
      }

      gameOverModal.classList.remove('hidden');
      addChatMessage(null, message, true);
    });

    // Draw offer received
    socket.on('game:draw-offered', ({ from }) => {
      drawOfferText.textContent = `${from} offers a draw. Accept?`;
      drawOfferModal.classList.remove('hidden');
    });

    // Chat
    socket.on('chat:message', ({ sender, message }) => {
      addChatMessage(sender, message);
    });

    // Errors
    socket.on('error:message', ({ message }) => {
      showToast(message, 'error');
      // Re-render to clear invalid selection
      selectedSquare = null;
      legalMoves = [];
      renderBoard(currentFen);
    });

    socket.on('disconnect', () => {
      showToast('Disconnected from server', 'error');
    });
  }

  // ── Event Listeners ──────────────────────────────────────────────
  function initEventListeners() {
    // Create room
    createRoomBtn.addEventListener('click', () => {
      playerName = playerNameInput.value.trim() || 'Player';
      socket.emit('room:create', { playerName });
    });

    // Join room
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

    // Refresh rooms
    refreshRoomsBtn.addEventListener('click', () => {
      socket.emit('rooms:refresh');
    });

    // Resign
    resignBtn.addEventListener('click', () => {
      if (!gameActive || !myColor) return;
      if (confirm('Are you sure you want to resign?')) {
        socket.emit('game:resign', { roomId: currentRoomId });
      }
    });

    // Draw offer
    drawBtn.addEventListener('click', () => {
      if (!gameActive || !myColor) return;
      socket.emit('game:draw-offer', { roomId: currentRoomId });
      showToast('Draw offer sent', 'success');
    });

    // Accept/decline draw
    acceptDrawBtn.addEventListener('click', () => {
      socket.emit('game:draw-accept', { roomId: currentRoomId });
      drawOfferModal.classList.add('hidden');
    });
    declineDrawBtn.addEventListener('click', () => {
      drawOfferModal.classList.add('hidden');
      showToast('Draw declined', '');
    });

    // Flip board
    flipBtn.addEventListener('click', () => {
      boardFlipped = !boardFlipped;
      renderCoordinates();
      renderBoard(currentFen);
    });

    // Leave game
    leaveBtn.addEventListener('click', () => {
      if (gameActive && myColor) {
        if (!confirm('Leaving will count as a loss. Leave?')) return;
      }
      currentRoomId = null;
      myColor = null;
      gameActive = false;
      selectedSquare = null;
      legalMoves = [];
      lastMove = null;
      moveHistory = [];
      chatMessages.innerHTML = '';
      moveHistoryEl.innerHTML = '';
      gameOverModal.classList.add('hidden');
      showScreen(lobbyScreen);
      socket.emit('rooms:refresh');
    });

    // Copy room code
    copyCodeBtn.addEventListener('click', () => {
      navigator.clipboard.writeText(currentRoomId).then(() => {
        showToast('Room code copied!', 'success');
      }).catch(() => {
        showToast('Failed to copy', 'error');
      });
    });

    // Back to lobby from game over
    backToLobbyBtn.addEventListener('click', () => {
      gameOverModal.classList.add('hidden');
      currentRoomId = null;
      myColor = null;
      gameActive = false;
      selectedSquare = null;
      legalMoves = [];
      lastMove = null;
      moveHistory = [];
      chatMessages.innerHTML = '';
      moveHistoryEl.innerHTML = '';
      showScreen(lobbyScreen);
      socket.emit('rooms:refresh');
    });

    // Chat
    chatSendBtn.addEventListener('click', sendChat);
    chatInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') sendChat();
    });
  }

  function sendChat() {
    const msg = chatInput.value.trim();
    if (!msg || !currentRoomId) return;
    socket.emit('chat:message', {
      roomId: currentRoomId,
      message: msg,
      playerName: playerName || 'Player'
    });
    chatInput.value = '';
  }

  // ── Initialize ───────────────────────────────────────────────────
  function init() {
    initSocket();
    initEventListeners();
    renderCoordinates();
    renderBoard(currentFen);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
