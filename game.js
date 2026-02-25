/* =============================================
   PUB NEWS CHALLENGE - Game Engine
   ============================================= */

(function () {
  'use strict';

  // =============================================
  // CONSTANTS
  // =============================================
  const MAX_CLUES   = 6;
  const MAX_GUESSES = 6;
  const STORAGE_KEY     = 'pubNewsChallenge_v2';
  const LOCAL_LB_KEY    = 'pubNewsLeaderboard_v1';   // fallback when offline
  const INITIALS_KEY    = 'pubNewsInitials_v1';
  const FIRESTORE_COLL  = 'leaderboard';

  const RATINGS = [
    'Better Luck Next Week', // 0
    'Just Made It',          // 1
    'Close!',                // 2
    'Good Work!',            // 3
    'Sharp!',                // 4
    'Brilliant!',            // 5
    'Genius!'                // 6
  ];

  const CLUE_EMOJIS = ['🔴', '🟠', '🟡', '🟢', '🔵', '🟣'];
  const POINTS_PER_SCORE_UNIT = 10; // 0-60 pts/book, 0-180 pts/week

  // =============================================
  // FIREBASE — initialised once at startup
  // =============================================
  let db = null;   // Firestore instance (null = use localStorage fallback)

  function initFirebase() {
    try {
      if (
        typeof FIREBASE_CONFIG !== 'undefined' &&
        FIREBASE_CONFIG.projectId &&
        FIREBASE_CONFIG.projectId !== ''
      ) {
        firebase.initializeApp(FIREBASE_CONFIG);
        db = firebase.firestore();
      }
    } catch (e) {
      console.warn('Firebase init failed — using local leaderboard:', e);
      db = null;
    }
  }

  function isFirebaseReady() { return db !== null; }

  // =============================================
  // STATE
  // =============================================
  let state       = null;
  let weeklyBooks = null;
  let timerInterval = null;
  let activeLbTab   = 'points';

  // =============================================
  // DOM REFERENCES
  // =============================================
  const $ = id => document.getElementById(id);
  const el = {
    weekLabel:          $('week-label'),
    progressDots:       document.querySelectorAll('.progress-dot'),
    progressLabel:      $('book-progress-label'),
    cluesContainer:     $('clues-container'),
    guessSection:       $('guess-section'),
    guessForm:          $('guess-form'),
    guessInput:         $('guess-input'),
    revealBtn:          $('reveal-btn'),
    remainingCount:     $('remaining-count'),
    guessHistory:       $('guess-history'),
    guessList:          $('guess-list'),
    gameOver:           $('game-over'),
    resultIcon:         $('result-icon'),
    resultTitle:        $('result-title'),
    resultMeta:         $('result-meta'),
    resultScore:        $('result-score'),
    resultRating:       $('result-rating'),
    shareBtn:           $('share-btn'),
    nextBookBtn:        $('next-book-btn'),
    viewLeaderboardBtn: $('view-leaderboard-btn'),
    nextGameMsg:        $('next-game-msg'),
    statsBtn:           $('stats-btn'),
    statsModal:         $('stats-modal'),
    closeStats:         $('close-stats'),
    statsSummary:       $('stats-summary'),
    scoreDist:          $('score-distribution'),
    leaderboardBtn:     $('leaderboard-btn'),
    leaderboardModal:   $('leaderboard-modal'),
    closeLeaderboard:   $('close-leaderboard'),
    lbTabs:             $('lb-tabs'),
    lbContent:          $('lb-content'),
    lbMode:             $('lb-mode'),
    initialsModal:      $('initials-modal'),
    initialsForm:       $('initials-form'),
    initialsInput:      $('initials-input'),
    toast:              $('toast'),
    timerDisplay:       $('timer-display'),
  };

  // =============================================
  // WEEK / TIME HELPERS
  // =============================================

  function getLastTuesday(date) {
    const d = new Date(date);
    const daysSince = (d.getDay() + 5) % 7; // Tue=0 … Mon=6
    d.setDate(d.getDate() - daysSince);
    d.setHours(0, 0, 0, 0);
    return d;
  }

  function getTuesdayWeekKey(date) {
    const t = getLastTuesday(date);
    return `${t.getFullYear()}-${String(t.getMonth()+1).padStart(2,'0')}-${String(t.getDate()).padStart(2,'0')}`;
  }

  function getTuesdaySeed(date) {
    return Math.floor(getLastTuesday(date).getTime() / 86400000);
  }

  function getNextTuesdayMidnight() {
    const now = new Date();
    const daysUntil = ((2 - now.getDay() + 7) % 7) || 7;
    const next = new Date(now);
    next.setDate(now.getDate() + daysUntil);
    next.setHours(0, 0, 0, 0);
    return next;
  }

  function formatCountdown(ms) {
    if (ms <= 0) return '00:00:00';
    const s = Math.floor(ms / 1000);
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    const pad = n => String(n).padStart(2, '0');
    return d > 0 ? `${d}d ${pad(h)}:${pad(m)}:${pad(sec)}` : `${pad(h)}:${pad(m)}:${pad(sec)}`;
  }

  function isConsecutiveWeek(prevKey, currKey) {
    if (!prevKey) return false;
    const diff = new Date(currKey + 'T00:00:00') - new Date(prevKey + 'T00:00:00');
    return Math.round(diff / 86400000) === 7;
  }

  // =============================================
  // SEEDED SHUFFLE
  // =============================================

  function seededShuffle(arr, seed) {
    const a = [...arr];
    let s = Math.abs(seed | 0);
    for (let i = a.length - 1; i > 0; i--) {
      s = (Math.imul(s, 1664525) + 1013904223) | 0;
      const j = (s >>> 0) % (i + 1);
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // =============================================
  // BOOK SELECTION
  // =============================================

  function getWeeklyBooks(date) {
    const seed = getTuesdaySeed(date);
    const ordered = [
      CLASSICS[       seed           % CLASSICS.length],
      RECENT_BESTSELLERS[(seed * 3 + 11) % RECENT_BESTSELLERS.length],
      NYT_DECADE_ONES[(seed * 7 + 13) % NYT_DECADE_ONES.length],
    ];
    return seededShuffle(ordered, seed + 999);
  }

  // =============================================
  // GAME STATE STORAGE (localStorage)
  // =============================================

  function loadStorage() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) || null; }
    catch (_) { return null; }
  }

  function saveStorage(data) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); }
    catch (_) {}
  }

  function defaultStats() {
    return { gamesPlayed: 0, gamesWon: 0, currentStreak: 0, maxStreak: 0,
             dist: { 0:0, 1:0, 2:0, 3:0, 4:0, 5:0, 6:0 } };
  }

  function freshGameSlot() {
    return { gameState: 'playing', cluesRevealed: 1, guesses: [], score: null };
  }

  function initGame() {
    const weekKey = getTuesdayWeekKey(new Date());
    const saved   = loadStorage();
    const stats   = (saved && saved.stats) ? saved.stats : defaultStats();
    if (saved && saved.weekKey === weekKey) return saved;
    const fresh = {
      weekKey,
      activeBook:         0,
      games:              [freshGameSlot(), freshGameSlot(), freshGameSlot()],
      leaderboardUpdated: false,
      stats,
    };
    saveStorage(fresh);
    return fresh;
  }

  // =============================================
  // INITIALS STORAGE
  // =============================================

  function getInitials() { return localStorage.getItem(INITIALS_KEY) || null; }

  function saveInitials(val) {
    localStorage.setItem(INITIALS_KEY, val.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3));
  }

  // =============================================
  // LEADERBOARD — Firestore + localStorage fallback
  // =============================================

  function calcWeekPoints(games) {
    return games.reduce((sum, g) => sum + (g.score || 0) * POINTS_PER_SCORE_UNIT, 0);
  }

  /** Load all entries, sorted server-side or locally */
  async function loadLeaderboard() {
    if (isFirebaseReady()) {
      const snap = await db.collection(FIRESTORE_COLL)
        .orderBy('totalPoints', 'desc')
        .get();
      return snap.docs.map(d => d.data());
    }
    try { return JSON.parse(localStorage.getItem(LOCAL_LB_KEY)) || []; }
    catch (_) { return []; }
  }

  /**
   * Write (or merge) a player's weekly result.
   * Uses a Firestore transaction so concurrent writes are safe.
   * Falls back to localStorage when Firebase is not configured.
   */
  async function updateLeaderboardAsync(initials, weekKey, games) {
    const allWon  = games.every(g => g.gameState === 'won');
    const weekPts = calcWeekPoints(games);

    if (isFirebaseReady()) {
      const docRef = db.collection(FIRESTORE_COLL).doc(initials);
      await db.runTransaction(async (tx) => {
        const doc      = await tx.get(docRef);
        const existing = doc.exists
          ? doc.data()
          : { initials, totalPoints: 0, streak: 0, maxStreak: 0,
              lastWeekKey: null, lastWeekAllWon: false };

        // Don't double-count the same week
        if (existing.lastWeekKey === weekKey) return;

        const newStreak = allWon
          ? (isConsecutiveWeek(existing.lastWeekKey, weekKey) && existing.streak > 0
              ? existing.streak + 1 : 1)
          : 0;

        tx.set(docRef, {
          ...existing,
          initials,
          totalPoints:    existing.totalPoints + weekPts,
          streak:         newStreak,
          maxStreak:      Math.max(existing.maxStreak || 0, newStreak),
          lastWeekKey:    weekKey,
          lastWeekAllWon: allWon,
          updatedAt:      firebase.firestore.FieldValue.serverTimestamp(),
        });
      });
    } else {
      // localStorage fallback
      let lb;
      try { lb = JSON.parse(localStorage.getItem(LOCAL_LB_KEY)) || []; }
      catch (_) { lb = []; }

      let entry = lb.find(e => e.initials === initials);
      if (!entry) {
        entry = { initials, totalPoints: 0, streak: 0, maxStreak: 0,
                  lastWeekKey: null, lastWeekAllWon: false };
        lb.push(entry);
      }

      if (entry.lastWeekKey === weekKey) return;

      entry.totalPoints += weekPts;
      if (allWon) {
        entry.streak = (isConsecutiveWeek(entry.lastWeekKey, weekKey) && entry.streak > 0)
          ? entry.streak + 1 : 1;
        entry.maxStreak = Math.max(entry.maxStreak, entry.streak);
      } else {
        entry.streak = 0;
      }
      entry.lastWeekKey    = weekKey;
      entry.lastWeekAllWon = allWon;

      try { localStorage.setItem(LOCAL_LB_KEY, JSON.stringify(lb)); }
      catch (_) {}
    }
  }

  // =============================================
  // ACTIVE GAME HELPERS
  // =============================================

  function getActiveGame() { return state.games[state.activeBook]; }
  function getActiveBook() { return weeklyBooks[state.activeBook]; }
  function allGamesFinished() { return state.games.every(g => g.gameState !== 'playing'); }

  // =============================================
  // GUESS LOGIC
  // =============================================

  function normalizeTitle(str) {
    return str.toLowerCase()
      .replace(/^(the|a|an)\s+/i, '')
      .replace(/[^a-z0-9]/g, '');
  }

  function checkGuess(guess, book) {
    const targets = [book.title].concat(book.alternates || []);
    const g = normalizeTitle(guess);
    return targets.some(t => normalizeTitle(t) === g);
  }

  function calculateScore(cluesRevealed) {
    return Math.max(0, 7 - cluesRevealed);
  }

  // =============================================
  // RENDER HELPERS
  // =============================================

  function renderWeekLabel() {
    const [year, month, day] = state.weekKey.split('-').map(Number);
    const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    el.weekLabel.textContent = `Week of ${months[month-1]} ${day}, ${year}`;
  }

  function renderProgress() {
    const idx = state.activeBook;
    el.progressLabel.textContent = `Book ${idx + 1} of 3`;
    el.progressDots.forEach((dot, i) => {
      dot.classList.remove('active', 'won', 'lost');
      const g = state.games[i];
      if      (i === idx && g.gameState === 'playing') dot.classList.add('active');
      else if (g.gameState === 'won')                  dot.classList.add('won');
      else if (g.gameState === 'lost')                 dot.classList.add('lost');
    });
  }

  function renderClues() {
    const book = getActiveBook();
    const game = getActiveGame();
    el.cluesContainer.innerHTML = '';
    for (let i = 0; i < MAX_CLUES; i++) {
      const clue = book.clues[i];
      const card = document.createElement('div');
      card.className = 'clue-card';
      card.dataset.index = i;
      if (i < game.cluesRevealed) {
        card.classList.add('revealed');
        card.innerHTML = `
          <div class="clue-label">Clue ${i+1} &middot; ${escHtml(clue.label)}</div>
          <div class="clue-text">${escHtml(clue.text)}</div>`;
      } else {
        card.classList.add('locked');
        card.innerHTML = `
          <div class="clue-label">Clue ${i+1} &middot; ${escHtml(clue.label)}</div>
          <div class="clue-text" aria-hidden="true">Not yet revealed</div>`;
      }
      el.cluesContainer.appendChild(card);
    }
  }

  function renderGuessHistory() {
    const game = getActiveGame();
    if (!game.guesses.length) { el.guessHistory.classList.add('hidden'); return; }
    el.guessHistory.classList.remove('hidden');
    el.guessList.innerHTML = '';
    game.guesses.forEach((g, i) => {
      const isLast = i === game.guesses.length - 1;
      const isWin  = isLast && game.gameState === 'won';
      const li = document.createElement('li');
      li.className = 'guess-item';
      li.innerHTML = `<span class="guess-icon">${isWin ? '✅' : '❌'}</span>
                      <span class="guess-text">${escHtml(g)}</span>`;
      el.guessList.appendChild(li);
    });
  }

  function renderGuessControls() {
    const game = getActiveGame();
    el.remainingCount.textContent = MAX_GUESSES - game.guesses.length;
    el.revealBtn.disabled = game.cluesRevealed >= MAX_CLUES;
  }

  function renderGameOver() {
    const book = getActiveBook();
    const game = getActiveGame();
    const won  = game.gameState === 'won';

    el.guessSection.classList.add('hidden');
    el.gameOver.classList.remove('hidden');

    el.resultIcon.textContent   = won ? '🎉' : '📚';
    el.resultTitle.textContent  = book.title;
    el.resultMeta.textContent   = `by ${book.author} (${book.year < 0 ? Math.abs(book.year)+' BC' : book.year})`;
    el.resultScore.textContent  = `${game.score}/6`;
    el.resultRating.textContent = RATINGS[game.score];
    if (!won) el.resultRating.classList.add('lost');
    else      el.resultRating.classList.remove('lost');

    if (won) {
      el.gameOver.classList.add('celebrate');
      setTimeout(() => el.gameOver.classList.remove('celebrate'), 600);
    }

    const nextIdx = state.activeBook + 1;
    if (nextIdx < 3 && state.games[nextIdx].gameState === 'playing') {
      el.nextBookBtn.textContent = `Book ${nextIdx + 1} of 3 \u2192`;
      el.nextBookBtn.classList.remove('hidden');
      el.viewLeaderboardBtn.classList.add('hidden');
      el.nextGameMsg.classList.add('hidden');
    } else if (allGamesFinished()) {
      el.nextBookBtn.classList.add('hidden');
      el.viewLeaderboardBtn.classList.remove('hidden');
      el.nextGameMsg.classList.remove('hidden');

      // Fire-and-forget leaderboard update (don't block the render)
      if (!state.leaderboardUpdated) {
        state.leaderboardUpdated = true;
        saveStorage(state);
        const initials = getInitials();
        if (initials) {
          updateLeaderboardAsync(initials, state.weekKey, state.games)
            .catch(e => console.warn('Leaderboard update failed:', e));
        }
      }
    } else {
      el.nextBookBtn.classList.add('hidden');
      el.viewLeaderboardBtn.classList.add('hidden');
      el.nextGameMsg.classList.add('hidden');
    }

    el.shareBtn.focus();
  }

  function renderAll() {
    renderWeekLabel();
    renderProgress();
    renderClues();
    renderGuessHistory();
    const game = getActiveGame();
    if (game.gameState === 'playing') {
      el.gameOver.classList.add('hidden');
      el.guessSection.classList.remove('hidden');
      renderGuessControls();
    } else {
      renderGameOver();
    }
  }

  // =============================================
  // ACTIONS
  // =============================================

  function handleGuess(raw) {
    const guess = raw.trim();
    const game  = getActiveGame();
    const book  = getActiveBook();
    if (!guess || game.gameState !== 'playing') return;

    if (checkGuess(guess, book)) {
      game.guesses.push(guess);
      game.gameState = 'won';
      game.score     = calculateScore(game.cluesRevealed);
      updateStats(true, game.score);
      saveStorage(state);
      renderAll();
    } else {
      game.guesses.push(guess);
      shakeInput();
      if (game.guesses.length >= MAX_GUESSES || game.cluesRevealed >= MAX_CLUES) {
        game.gameState = 'lost';
        game.score     = 0;
        updateStats(false, 0);
        saveStorage(state);
        renderAll();
        showToast('Better luck next week!');
      } else {
        game.cluesRevealed++;
        saveStorage(state);
        renderClues();
        renderGuessHistory();
        renderGuessControls();
        showToast("Not quite — here's another clue!");
      }
    }
  }

  function handleRevealClue() {
    const game = getActiveGame();
    if (game.gameState !== 'playing' || game.cluesRevealed >= MAX_CLUES) return;
    game.cluesRevealed++;
    saveStorage(state);
    renderClues();
    renderGuessControls();
    showToast('Clue revealed!');
  }

  function handleNextBook() {
    const nextIdx = state.activeBook + 1;
    if (nextIdx >= 3) return;
    state.activeBook = nextIdx;
    saveStorage(state);
    el.gameOver.classList.add('hidden');
    el.gameOver.classList.remove('celebrate');
    el.resultRating.classList.remove('lost');
    el.guessHistory.classList.add('hidden');
    el.guessList.innerHTML = '';
    el.guessSection.classList.remove('hidden');
    el.guessInput.value = '';
    el.guessInput.focus();
    renderAll();
  }

  function updateStats(won, score) {
    const s = state.stats;
    s.gamesPlayed++;
    if (won) { s.gamesWon++; s.currentStreak++; s.maxStreak = Math.max(s.maxStreak, s.currentStreak); }
    else      { s.currentStreak = 0; }
    s.dist[score] = (s.dist[score] || 0) + 1;
  }

  // =============================================
  // SHARE
  // =============================================

  function buildShareText() {
    const game = getActiveGame();
    const won  = game.gameState === 'won';
    const lines = [
      `PUB NEWS CHALLENGE ${state.weekKey}`,
      `Book ${state.activeBook + 1}: ${game.score}/6 — ${RATINGS[game.score || 0]} 🦚`,
      ''
    ];
    for (let i = 0; i < MAX_CLUES; i++) {
      const dot = CLUE_EMOJIS[i];
      let mark;
      if      (i < game.guesses.length - 1)       mark = '❌';
      else if (i === game.guesses.length - 1)      mark = won ? '✅' : '❌';
      else if (i < game.cluesRevealed)             mark = '👀';
      else                                         mark = '🔒';
      lines.push(`${dot} ${mark}`);
    }
    lines.push('');
    lines.push('Play at: pubnewschallenge.com');
    return lines.join('\n');
  }

  function handleShare() {
    const text = buildShareText();
    if (navigator.share) navigator.share({ text }).catch(() => copyToClipboard(text));
    else copyToClipboard(text);
  }

  function copyToClipboard(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text)
        .then(() => showToast('Results copied to clipboard! 🦚'))
        .catch(() => legacyCopy(text));
    } else {
      legacyCopy(text);
    }
  }

  function legacyCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    showToast('Results copied to clipboard! 🦚');
  }

  // =============================================
  // TIMER
  // =============================================

  function updateTimer() {
    el.timerDisplay.textContent = `Resets in ${formatCountdown(getNextTuesdayMidnight() - new Date())}`;
    const newKey = getTuesdayWeekKey(new Date());
    if (newKey !== state.weekKey) {
      clearInterval(timerInterval);
      state       = initGame();
      weeklyBooks = getWeeklyBooks(new Date());
      renderAll();
      startTimer();
    }
  }

  function startTimer() {
    updateTimer();
    timerInterval = setInterval(updateTimer, 1000);
  }

  // =============================================
  // INITIALS MODAL
  // =============================================

  function showInitialsModal() {
    el.initialsModal.classList.remove('hidden');
    el.initialsInput.focus();
  }

  function hideInitialsModal() {
    el.initialsModal.classList.add('hidden');
  }

  function handleInitialsSubmit(e) {
    e.preventDefault();
    const raw = el.initialsInput.value.replace(/[^a-zA-Z]/g, '');
    if (raw.length < 1) {
      el.initialsInput.classList.add('shake');
      setTimeout(() => el.initialsInput.classList.remove('shake'), 450);
      showToast('Please enter at least 1 letter');
      return;
    }
    saveInitials(raw);
    hideInitialsModal();
    el.guessInput.focus();
  }

  // =============================================
  // STATS MODAL  (personal, localStorage)
  // =============================================

  function openStats() {
    const s = state.stats;
    const winPct = s.gamesPlayed ? Math.round((s.gamesWon / s.gamesPlayed) * 100) : 0;
    el.statsSummary.innerHTML = `
      <div class="stat-block"><div class="stat-value">${s.gamesPlayed}</div><div class="stat-label">Played</div></div>
      <div class="stat-block"><div class="stat-value">${winPct}</div><div class="stat-label">Win %</div></div>
      <div class="stat-block"><div class="stat-value">${s.currentStreak}</div><div class="stat-label">Current Streak</div></div>
      <div class="stat-block"><div class="stat-value">${s.maxStreak}</div><div class="stat-label">Max Streak</div></div>
    `;
    const maxCount  = Math.max(1, ...Object.values(s.dist));
    const labels    = ['6','5','4','3','2','1','0'];
    const labelText = { '6':'Genius','5':'Brilliant','4':'Sharp','3':'Good','2':'Close','1':'Made It','0':'Missed' };
    el.scoreDist.innerHTML = labels.map(key => {
      const count = s.dist[key] || 0;
      const pct   = Math.round((count / maxCount) * 100);
      const isCurrent = state.games.some(g => g.score !== null && String(g.score) === key);
      return `
        <div class="dist-row">
          <div class="dist-label" title="${labelText[key]}">${key}</div>
          <div class="dist-bar-wrap">
            <div class="dist-bar ${isCurrent ? 'highlight' : ''}" style="width:${Math.max(4, pct)}%"></div>
          </div>
          <div class="dist-count">${count}</div>
        </div>`;
    }).join('');
    el.statsModal.classList.remove('hidden');
  }

  function closeStats() { el.statsModal.classList.add('hidden'); }

  // =============================================
  // LEADERBOARD MODAL  (multiplayer via Firestore)
  // =============================================

  async function openLeaderboard() {
    el.leaderboardModal.classList.remove('hidden');

    // Update mode badge
    if (el.lbMode) {
      el.lbMode.textContent = isFirebaseReady() ? '🌐 Multiplayer' : '💻 Local only';
      el.lbMode.title = isFirebaseReady()
        ? 'Scores synced across all devices'
        : 'Add Firebase config to enable multiplayer';
    }

    await renderLeaderboard(activeLbTab);
  }

  function closeLeaderboard() { el.leaderboardModal.classList.add('hidden'); }

  async function renderLeaderboard(tab) {
    activeLbTab = tab;

    // Tab active states
    el.lbTabs.querySelectorAll('.lb-tab').forEach(btn => {
      const active = btn.dataset.lbTab === tab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active);
    });

    // Show loading state
    el.lbContent.innerHTML = '<p class="lb-empty lb-loading">Loading scores&#8230;</p>';

    let lb;
    try {
      lb = await loadLeaderboard();
    } catch (e) {
      el.lbContent.innerHTML = '<p class="lb-empty">Could not load leaderboard. Check your connection.</p>';
      return;
    }

    const initials   = getInitials();
    const weekPts    = calcWeekPoints(state.games);
    const weekDone   = allGamesFinished();

    // Week summary strip (only when all 3 books are finished)
    let summaryHtml = '';
    if (weekDone) {
      const allWon = state.games.every(g => g.gameState === 'won');
      summaryHtml = `
        <div class="lb-week-summary">
          <div class="week-pts">${weekPts}</div>
          <div class="week-pts-label">Your points this week${allWon ? ' · Perfect week! 🔥' : ''}</div>
        </div>`;
    }

    if (!lb.length) {
      el.lbContent.innerHTML = summaryHtml + '<p class="lb-empty">No scores yet — play to be first!</p>';
      return;
    }

    // Sort for the selected tab
    const sorted = [...lb].sort((a, b) =>
      tab === 'streak'
        ? (b.streak - a.streak) || (b.totalPoints - a.totalPoints)
        : (b.totalPoints - a.totalPoints) || (b.streak - a.streak)
    );

    const colHeader = tab === 'streak' ? 'Streak' : 'Points';
    const colVal    = e => tab === 'streak'
      ? `${e.streak} wk${e.streak !== 1 ? 's' : ''}`
      : e.totalPoints.toLocaleString();

    const medals = ['🥇', '🥈', '🥉'];

    const rows = sorted.map((entry, i) => {
      const rank  = i + 1;
      const isYou = initials && entry.initials === initials;
      const medal = rank <= 3 ? `<span class="lb-medal">${medals[i]}</span>` : `<span class="lb-rank-num">${rank}</span>`;
      return `
        <tr class="${isYou ? 'lb-you' : ''}">
          <td class="lb-rank-cell">${medal}</td>
          <td class="lb-initials">${escHtml(entry.initials)}</td>
          <td class="lb-streak">${entry.streak > 0 ? '🔥'.repeat(Math.min(entry.streak, 5)) + (entry.streak > 5 ? ` ×${entry.streak}` : '') : '—'}</td>
          <td class="lb-value">${colVal(entry)}</td>
        </tr>`;
    }).join('');

    el.lbContent.innerHTML = `
      ${summaryHtml}
      <table class="lb-table">
        <thead>
          <tr>
            <th></th>
            <th>Player</th>
            <th>Streak</th>
            <th>${colHeader}</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>`;
  }

  // =============================================
  // UTILITIES
  // =============================================

  function escHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  let toastTimer = null;
  function showToast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.remove('hidden');
    el.toast.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.toast.classList.remove('show');
      setTimeout(() => el.toast.classList.add('hidden'), 300);
    }, 2200);
  }

  function shakeInput() {
    el.guessInput.classList.remove('shake');
    void el.guessInput.offsetWidth;
    el.guessInput.classList.add('shake');
    setTimeout(() => el.guessInput.classList.remove('shake'), 450);
  }

  // =============================================
  // EVENT BINDING
  // =============================================

  function bindEvents() {
    el.guessForm.addEventListener('submit', e => {
      e.preventDefault();
      const val = el.guessInput.value;
      el.guessInput.value = '';
      handleGuess(val);
    });

    el.revealBtn.addEventListener('click', handleRevealClue);
    el.shareBtn.addEventListener('click', handleShare);
    el.nextBookBtn.addEventListener('click', handleNextBook);
    el.viewLeaderboardBtn.addEventListener('click', openLeaderboard);

    el.statsBtn.addEventListener('click', openStats);
    el.closeStats.addEventListener('click', closeStats);
    el.statsModal.querySelector('.modal-overlay').addEventListener('click', closeStats);

    el.leaderboardBtn.addEventListener('click', openLeaderboard);
    el.closeLeaderboard.addEventListener('click', closeLeaderboard);
    el.leaderboardModal.querySelector('.modal-overlay').addEventListener('click', closeLeaderboard);

    el.lbTabs.addEventListener('click', e => {
      const btn = e.target.closest('.lb-tab');
      if (btn) renderLeaderboard(btn.dataset.lbTab);
    });

    el.initialsForm.addEventListener('submit', handleInitialsSubmit);

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') { closeStats(); closeLeaderboard(); }
    });
  }

  // =============================================
  // INIT
  // =============================================

  function main() {
    initFirebase();
    state       = initGame();
    weeklyBooks = getWeeklyBooks(new Date());
    bindEvents();
    renderAll();
    startTimer();
    if (!getInitials()) showInitialsModal();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', main);
  } else {
    main();
  }

})();
