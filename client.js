// Simple text wrap and speech bubble drawing
function wrapText(ctx, text, maxWidth) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    const test = line ? line + ' ' + w : w;
    if (ctx.measureText(test).width <= maxWidth || !line) {
      line = test;
    } else {
      lines.push(line);
      line = w;
    }
  }
  if (line) lines.push(line);
  return lines.slice(0, 3); // cap lines
}

function drawSpeechBubble(x, y, text, zoom) {
  const pad = 6 / zoom;
  const maxWidth = 180 / zoom;
  ctx.font = `${13/zoom}px system-ui, Arial`;
  const lines = wrapText(ctx, text, maxWidth);
  const lineHeight = 16 / zoom;
  const width = Math.min(maxWidth, Math.max(...lines.map(l => ctx.measureText(l).width), 40/zoom));
  const height = lines.length * lineHeight + pad*2;
  const rx = x - width/2 - pad;
  const ry = y - height - 12/zoom;

  // Bubble box
  ctx.save();
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.strokeStyle = 'rgba(0,0,0,0.6)';
  ctx.lineWidth = 1.5 / zoom;
  roundedRect(ctx, rx, ry, width + pad*2, height, 8/zoom);
  ctx.fill();
  ctx.stroke();
  // Tail
  ctx.beginPath();
  ctx.moveTo(x - 6/zoom, y - 12/zoom);
  ctx.lineTo(x + 0, y - 4/zoom);
  ctx.lineTo(x + 6/zoom, y - 12/zoom);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Text
  ctx.fillStyle = '#111';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], x, ry + pad + lineHeight/2 + i*lineHeight);
  }
  ctx.restore();
}

const socket = io();

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const onlineEl = document.getElementById('online');
const nameInput = document.getElementById('name');
const saveNameBtn = document.getElementById('saveName');
const chatEl = document.getElementById('chat');
const chatToggleBtn = document.getElementById('chatToggle');
const messagesEl = document.getElementById('messages');
const emojiBtn = document.getElementById('emojiBtn');
const emojiPanel = document.getElementById('emojiPanel');
const bagBtn = document.getElementById('bagBtn');
const bagPanel = document.getElementById('bagPanel');
const shopBtn = document.getElementById('shopBtn');
const shopPanel = document.getElementById('shopPanel');
const scoreDisplay = document.getElementById('scoreDisplay');
const leaderboardBtn = document.getElementById('leaderboardBtn');
const leaderboardPanel = document.getElementById('leaderboardPanel');
const leaderboardList = document.getElementById('leaderboardList');
const closeLeaderboard = document.getElementById('closeLeaderboard');
const adminBtn = document.getElementById('adminBtn');
const adminPanel = document.getElementById('adminPanel');
const closeAdmin = document.getElementById('closeAdmin');
const adminStats = document.getElementById('adminStats');
const adminPlayers = document.getElementById('adminPlayers');

let myId = null;
let world = { width: 2000, height: 2000 };
const players = {}; // id -> { id, x, y, name, color, score, coins }
const collectibles = {}; // id -> { id, x, y, type, value }
let collectibleTypes = {};
let leaderboard = [];
let isAdmin = false;

// Camera & player visuals
// zoom - הערך הנוכחי על המסך
// targetZoom - הערך שאליו מתקרבים בהדרגה (לזום חלק בלי קפיצות)
const CAMERA = { zoom: 1, targetZoom: 1 };
const PLAYER_SCALE = 1.35; // make player a bit bigger
const SMOOTHING = 14; // higher = snappier

// For orientation and smoother visuals
const lastPos = {}; // id -> {x,y}
const lastAngle = {}; // id -> rad
const walkPhase = {}; // id -> phase for walk cycle
let lastTime = performance.now();
// Click-to-move target (world coords)
let currentTarget = null;
// Chat bubbles per player
const bubbles = {}; // id -> { text, ts }
// Smoothed render positions
const renderPos = {}; // id -> {x,y}

function resize() {
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
}
window.addEventListener('resize', resize);
resize();

// Click-to-move: set a destination on click, keep moving until arrival
canvas.addEventListener('click', (e) => {
  const rect = canvas.getBoundingClientRect();
  const sx = e.clientX - rect.left;
  const sy = e.clientY - rect.top;
  const me = players[myId];
  if (!me) return;
  // Screen -> world with zoomed camera centered on me
  const wx = (me.x) + (sx - canvas.width/2) / CAMERA.zoom;
  const wy = (me.y) + (sy - canvas.height/2) / CAMERA.zoom;
  currentTarget = {
    x: Math.max(0, Math.min(world.width, wx)),
    y: Math.max(0, Math.min(world.height, wy))
  };
});
// Right-click cancels target
canvas.addEventListener('contextmenu', (e) => { e.preventDefault(); currentTarget = null; });

// Send movement toward target at 30fps while a target exists
setInterval(() => {
  const me = players[myId];
  if (!me || !currentTarget) return;
  const dx = currentTarget.x - me.x;
  const dy = currentTarget.y - me.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 3) { currentTarget = null; return; }
  socket.emit('player:moveTo', currentTarget);
}, 33);

// Chat UI
const chatForm = document.getElementById('chatForm');
const chatInput = document.getElementById('chatInput');

// Emoji picker
const EMOJIS = ['🙂','😂','😍','👍','🔥','❤️','🎉','✨','😎','🤔','🙏','👏','😴','🤖','🐱','⚽','🎮','🎵','🍕','🍔','🍟','🍩','🍓','☕','🌙','🌧️','🌈','🚀','📷','💡','🧠'];
function renderEmojiPanel() {
  emojiPanel.innerHTML = '';
  EMOJIS.forEach(ch => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'emojiItem';
    b.textContent = ch;
    b.addEventListener('click', () => {
      insertAtCursor(chatInput, ch);
      closeEmojiPanel();
    });
    emojiPanel.appendChild(b);
  });
}
function openEmojiPanel() {
  if (!emojiPanel.classList.contains('open')) {
    renderEmojiPanel();
    emojiPanel.classList.add('open');
    emojiPanel.setAttribute('aria-hidden', 'false');
  }
}
function closeEmojiPanel() {
  emojiPanel.classList.remove('open');
  emojiPanel.setAttribute('aria-hidden', 'true');
}
function toggleEmojiPanel() {
  if (emojiPanel.classList.contains('open')) closeEmojiPanel(); else openEmojiPanel();
}
function insertAtCursor(input, text) {
  const start = input.selectionStart ?? input.value.length;
  const end = input.selectionEnd ?? start;
  const v = input.value;
  input.value = v.slice(0, start) + text + v.slice(end);
  const pos = start + text.length;
  input.setSelectionRange(pos, pos);
  input.focus();
}
emojiBtn.addEventListener('click', (e) => { e.stopPropagation(); toggleEmojiPanel(); });
document.addEventListener('click', (e) => {
  if (!emojiPanel.contains(e.target) && e.target !== emojiBtn) closeEmojiPanel();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeEmojiPanel(); });

// Bag / Inventory UI next to emoji button — modal window with close button
const STARTER_ITEMS = [
  { key: 'WoodenStick', name: 'מקל עץ', type: 'tool', icon: '🪵' },
  { key: 'Apple', name: 'תפוח', type: 'tool', icon: '🍎' },
  { key: 'StarterShirt', name: 'חולצת התחלה', type: 'clothes-shirt', icon: '👕' },
  { key: 'StarterPants', name: 'מכנס התחלה', type: 'clothes-pants', icon: '👖' },
  { key: 'StarterHat', name: 'כובע', type: 'tool', icon: '🧢' },
];
let shopItems = {};
const inventory = [];
function addSystemMessage(text) {
  const div = document.createElement('div');
  div.className = 'msg system';
  div.textContent = text;
  messagesEl.appendChild(div);
  messagesEl.scrollTop = messagesEl.scrollHeight;
}
function positionBagPanel() {
  // מרכזי: אין מיקום יחסי, המודאל ממורכז ע"י Flex על #bagPanel.
  if (bagPanel) { bagPanel.style.left = ''; bagPanel.style.top = ''; }
}
function renderBagPanel() {
  bagPanel.innerHTML = '';
  const win = document.createElement('div');
  win.className = 'bagWindow';
  const header = document.createElement('div');
  header.className = 'bagHeader';
  const title = document.createElement('div');
  title.className = 'title';
  title.textContent = 'תיק — פריטי התחלה';
  const close = document.createElement('button');
  close.className = 'closeBtn';
  close.type = 'button';
  close.textContent = '✕';
  close.addEventListener('click', () => closeBagPanel());
  header.appendChild(title); header.appendChild(close);
  const body = document.createElement('div');
  body.className = 'bagBody';
  const grid = document.createElement('div');
  grid.className = 'bagGrid';
  STARTER_ITEMS.forEach(item => {
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.className = 'bagCell';
    const icon = document.createElement('div'); icon.className = 'icon'; icon.textContent = item.icon || '🎒';
    const name = document.createElement('div'); name.className = 'name'; name.textContent = item.name;
    cell.appendChild(icon); cell.appendChild(name);
    cell.addEventListener('click', () => {
      if (item.type === 'tool') {
        // Standard starter items
        if (inventory.includes(item.key)) return; // Should be distinct
        inventory.push(item.key);
        addSystemMessage('נוסף לתיק: ' + item.name);
      } else if (item.type === 'clothes-shirt') {
        addSystemMessage('לבשת: חולצת התחלה');
      } else if (item.type === 'clothes-pants') {
        addSystemMessage('לבשת: מכנס התחלה');
      }
    });
    grid.appendChild(cell);
  });

  // Add shop items to bag if owned
  const me = players[myId];
  if (me && me.inventory) {
    me.inventory.forEach(itemId => {
      const item = shopItems[itemId];
      if (!item) return;
      
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'bagCell';
      
      // Icons based on slot/type
      let iconChar = '🎒';
      if (item.slot === 'hand') iconChar = '🗡️';
      else if (item.slot === 'offhand') iconChar = '🛡️';
      else if (item.slot === 'hat') iconChar = '⛑️';
      else if (item.slot === 'cape') iconChar = '🧣';

      const icon = document.createElement('div'); icon.className = 'icon'; icon.textContent = iconChar;
      const name = document.createElement('div'); name.className = 'name'; name.textContent = item.name;
      
      cell.appendChild(icon); cell.appendChild(name);
      
      // Click to equip
      cell.addEventListener('click', () => {
        socket.emit('player:equip', { slot: item.slot, itemId: itemId });
        addSystemMessage('לבשת: ' + item.name);
        closeBagPanel();
      });
      
      grid.appendChild(cell);
    });
  }

  body.appendChild(grid);
  win.appendChild(header); win.appendChild(body);
  bagPanel.appendChild(win);
}
function openBagPanel() {
  if (!bagPanel.classList.contains('open')) {
    renderBagPanel();
    bagPanel.classList.add('open');
    bagPanel.setAttribute('aria-hidden', 'false');
  }
}
function closeBagPanel() {
  bagPanel.classList.remove('open');
  bagPanel.setAttribute('aria-hidden', 'true');
}
function toggleBagPanel() {
  if (bagPanel.classList.contains('open')) closeBagPanel(); else openBagPanel();
}
if (bagBtn) {
  bagBtn.addEventListener('click', (e) => { e.stopPropagation(); toggleBagPanel(); });
}
document.addEventListener('click', (e) => {
  if (bagPanel && !bagPanel.contains(e.target) && e.target !== bagBtn) closeBagPanel();
});

// Shop UI
function renderShopPanel() {
  shopPanel.innerHTML = '';
  const win = document.createElement('div');
  win.className = 'shopWindow';
  
  const header = document.createElement('div');
  header.className = 'shopHeader';
  const title = document.createElement('div');
  title.className = 'title';
  title.textContent = 'חנות חפצים';
  const close = document.createElement('button');
  close.className = 'closeBtn';
  close.type = 'button';
  close.textContent = '✕';
  close.addEventListener('click', () => closeShopPanel());
  header.appendChild(title); header.appendChild(close);
  
  const body = document.createElement('div');
  body.className = 'shopBody';
  const grid = document.createElement('div');
  grid.className = 'shopGrid';
  
  const me = players[myId];
  const myCoins = me ? (me.coins || 0) : 0;
  const myInv = me ? (me.inventory || []) : [];

  Object.keys(shopItems).forEach(id => {
    const item = shopItems[id];
    const owned = myInv.includes(id);
    const canAfford = myCoins >= item.cost;
    
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.className = 'shopCell';
    if (owned) cell.classList.add('owned');
    else if (!canAfford) cell.classList.add('cant-afford');
    
    let iconChar = '🛒';
    if (item.slot === 'hand') iconChar = '🗡️';
    else if (item.slot === 'offhand') iconChar = '🛡️';
    else if (item.slot === 'hat') iconChar = '⛑️';
    else if (item.slot === 'cape') iconChar = '🧣';

    const icon = document.createElement('div'); icon.className = 'icon'; icon.textContent = iconChar;
    const name = document.createElement('div'); name.className = 'name'; name.textContent = item.name;
    const price = document.createElement('div'); price.className = 'price'; 
    price.textContent = owned ? 'נקנה' : `${item.cost} 🪙`;
    
    cell.appendChild(icon); cell.appendChild(name); cell.appendChild(price);
    
    cell.addEventListener('click', () => {
      if (owned) return;
      if (!canAfford) {
        addSystemMessage('אין לך מספיק מטבעות!');
        return;
      }
      // Optimistic update handled by server response usually, but we can emit immediately
      socket.emit('shop:buy', id);
    });
    
    grid.appendChild(cell);
  });
  
  body.appendChild(grid);
  win.appendChild(header); win.appendChild(body);
  shopPanel.appendChild(win);
}

function openShopPanel() {
  if (!shopPanel.classList.contains('open')) {
    renderShopPanel();
    shopPanel.classList.add('open');
    shopPanel.setAttribute('aria-hidden', 'false');
  }
}
function closeShopPanel() {
  shopPanel.classList.remove('open');
  shopPanel.setAttribute('aria-hidden', 'true');
}
function toggleShopPanel() {
  if (shopPanel.classList.contains('open')) closeShopPanel(); else openShopPanel();
}

if (shopBtn) {
  shopBtn.addEventListener('click', (e) => { e.stopPropagation(); toggleShopPanel(); });
}
document.addEventListener('click', (e) => {
  if (shopPanel && !shopPanel.contains(e.target) && e.target !== shopBtn) closeShopPanel();
});

// Toggle history overlay
chatToggleBtn.addEventListener('click', () => {
  const open = chatEl.classList.toggle('history-open');
  chatToggleBtn.setAttribute('aria-expanded', String(open));
  chatToggleBtn.textContent = open ? 'סגור היסטוריה' : 'הצג היסטוריה';
  if (open) {
    // scroll to bottom when opening
    messagesEl.scrollTop = messagesEl.scrollHeight;
    messagesEl.setAttribute('aria-hidden', 'false');
  } else {
    messagesEl.setAttribute('aria-hidden', 'true');
  }
});

chatForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = chatInput.value.trim();
  if (text) socket.emit('chat:message', text);
  chatInput.value = '';
});

socket.on('chat:message', (m) => {
  const div = document.createElement('div');
  div.className = 'msg';
  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = m.name + ':';
  const text = document.createElement('span');
  text.textContent = ' ' + m.text;
  div.appendChild(name);
  div.appendChild(text);
  messagesEl.appendChild(div);
  messagesEl.scrollTop = messagesEl.scrollHeight;
  // show bubble above the speaking player for a few seconds
  // נשתמש ב-performance.now כדי שיהיה תואם לזמן ב-draw()
  bubbles[m.id] = { text: String(m.text || '').slice(0, 200), ts: performance.now() };
});

saveNameBtn.addEventListener('click', () => {
  const n = nameInput.value.trim() || 'שחקן';
  socket.emit('player:updateName', n);
});

// Socket events
socket.on('connect', () => {
  statusEl.textContent = 'מחובר';
});

socket.on('disconnect', () => {
  statusEl.textContent = 'מנותק';
  if (onlineEl) onlineEl.textContent = 'מחוברים: 0';
});

socket.on('init', (state) => {
  myId = state.id;
  world = state.world;
  shopItems = state.shopItems || {};
  collectibleTypes = state.collectibleTypes || {};
  Object.keys(state.players).forEach((id) => {
    players[id] = state.players[id];
    lastPos[id] = { x: players[id].x, y: players[id].y };
    renderPos[id] = { x: players[id].x, y: players[id].y };
    lastAngle[id] = 0;
    walkPhase[id] = 0;
  });
  if (state.collectibles) {
    Object.keys(state.collectibles).forEach(id => {
      collectibles[id] = state.collectibles[id];
    });
  }
  if (state.leaderboard) {
    leaderboard = state.leaderboard;
    updateLeaderboard();
  }
  statusEl.textContent = 'מחובר';
  if (onlineEl) onlineEl.textContent = 'מחוברים: ' + Object.keys(players).length;
  updateScoreDisplay();
  if (isAdmin) renderAdminPanel();
});

socket.on('player:join', (p) => { 
  players[p.id] = p; 
  lastPos[p.id] = { x: p.x, y: p.y };
  renderPos[p.id] = { x: p.x, y: p.y };
  lastAngle[p.id] = 0;
  walkPhase[p.id] = 0;
  if (onlineEl) onlineEl.textContent = 'מחוברים: ' + Object.keys(players).length;
   if (isAdmin) renderAdminPanel();
});
socket.on('player:update', (p) => { 
  // שמור את כל השדות הקיימים (כולל isStarred, isInvisible, coins, score) כדי שלא יאבדו
  if (players[p.id]) {
    // שמור את המטבעות והניקוד הקיימים לפני העדכון
    const existingCoins = typeof players[p.id].coins === 'number' ? players[p.id].coins : 0;
    const existingScore = typeof players[p.id].score === 'number' ? players[p.id].score : 0;
    
    // עדכן את כל השדות חוץ ממטבעות וניקוד
    const { coins, score, ...rest } = p;
    Object.assign(players[p.id], rest);
    
    // עדכן מטבעות וניקוד - הגן מפני איפוס בטעות
    // כלל: עדכן רק אם השרת שולח ערך מוגדר (לא undefined/null)
    // אם השרת שולח 0 והערך הקיים גדול מ-0, שמור את הערך הקיים (מונע איפוס בטעות)
    if (p.coins !== undefined && p.coins !== null && typeof p.coins === 'number') {
      // אם השרת שולח 0 אבל יש לנו ערך קיים גדול מ-0, אל תאפס (שמור את הערך הקיים)
      if (p.coins === 0 && existingCoins > 0) {
        // שמור את הערך הקיים - אל תאפס
        players[p.id].coins = existingCoins;
      } else {
        // אחרת, עדכן לערך החדש מהשרת (גם אם זה 0)
        players[p.id].coins = p.coins;
      }
    } else {
      // אם העדכון לא כולל מטבעות, שמור את הערך הקיים
      players[p.id].coins = existingCoins;
    }
    
    if (p.score !== undefined && p.score !== null && typeof p.score === 'number') {
      // אם השרת שולח 0 אבל יש לנו ערך קיים גדול מ-0, אל תאפס (שמור את הערך הקיים)
      if (p.score === 0 && existingScore > 0) {
        // שמור את הערך הקיים - אל תאפס
        players[p.id].score = existingScore;
      } else {
        // אחרת, עדכן לערך החדש מהשרת (גם אם זה 0)
        players[p.id].score = p.score;
      }
    } else {
      // אם העדכון לא כולל ניקוד, שמור את הערך הקיים
      players[p.id].score = existingScore;
    }
  } else {
    players[p.id] = p;
    // וודא שהמטבעות והניקוד תמיד מספרים
    if (players[p.id].coins === undefined || players[p.id].coins === null) {
      players[p.id].coins = 0;
    }
    if (players[p.id].score === undefined || players[p.id].score === null) {
      players[p.id].score = 0;
    }
  }
  // עדכן את התצוגה אם זה השחקן שלי
  if (p.id === myId) {
    updateScoreDisplay();
  }
  // עדכן את פאנל המנהלים אם הוא פתוח
  if (isAdmin && adminPanel && adminPanel.classList.contains('open')) {
    renderAdminPanel();
  }
});
socket.on('collectible:spawn', (c) => { collectibles[c.id] = c; });
socket.on('collectible:collected', (data) => {
  delete collectibles[data.collectibleId];
  // עדכן את המטבעות והניקוד של השחקן שאוסף
  if (players[data.playerId]) {
    players[data.playerId].score = data.score;
    players[data.playerId].coins = data.coins;
  }
  if (data.playerId === myId) {
    updateScoreDisplay();
    // הצג אפקט מטבעות בלבד (אין יותר ניקוד / מטבעות כחולים)
    const collectibleType = data.collectibleType;
    const typeInfo = collectibleTypes[collectibleType];
    
    if (typeInfo && typeInfo.givesCoins) {
      const oldCoins = (players[myId]?.coins || 0) - (data.value || 0);
      const coinsGained = data.coins - oldCoins;
      if (coinsGained > 0) {
        showCoinsCollectionEffect(coinsGained);
      }
    }
  }
  if (isAdmin) renderAdminPanel();
});
socket.on('leaderboard:update', (lb) => {
  leaderboard = lb;
  updateLeaderboard();
});
socket.on('admin:coinsGranted', (data) => {
  const amount = data && typeof data.amount === 'number' ? data.amount : 0;
  const fromName = (data && data.fromName) || 'מנהל';
  if (amount > 0) {
    showAdminGiftNotice(amount, fromName);
    // גם הודעת מערכת בצ'אט כדי שהשחקן יראה בהיסטוריה
    addSystemMessage(`קיבלת ${amount} מטבעות ממנהל (${fromName}).`);
  }
});
socket.on('player:leave', (id) => { 
  delete players[id]; 
  delete lastPos[id]; 
  delete renderPos[id];
  delete lastAngle[id]; 
  delete walkPhase[id];
  if (onlineEl) onlineEl.textContent = 'מחוברים: ' + Object.keys(players).length;
  if (isAdmin) renderAdminPanel();
});

// Coins / leaderboard UI functions
function updateScoreDisplay() {
  const me = players[myId];
  if (!scoreDisplay || !me) return;
  scoreDisplay.textContent = `מטבעות: ${me.coins || 0}`;
}

function updateLeaderboard() {
  if (!leaderboardList) return;
  leaderboardList.innerHTML = '';
  if (leaderboard.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'leaderboardEmpty';
    empty.textContent = 'אין תוצאות עדיין';
    leaderboardList.appendChild(empty);
    return;
  }
  leaderboard.forEach((entry, index) => {
    const row = document.createElement('div');
    row.className = 'leaderboardRow';
    if (entry.id === myId) row.classList.add('isMe');
    const rank = document.createElement('span');
    rank.className = 'rank';
    rank.textContent = `${index + 1}.`;
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = entry.name;
    const score = document.createElement('span');
    score.className = 'score';
    score.textContent = `${entry.coins} מטבעות`;
    row.appendChild(rank);
    row.appendChild(name);
    row.appendChild(score);
    leaderboardList.appendChild(row);
  });
}

function showCollectionEffect(points) {
  // Create floating text effect
  const me = players[myId];
  if (!me) return;
  const rp = renderPos[myId] || { x: me.x, y: me.y };
  const effect = {
    text: `+${points}`,
    x: rp.x,
    y: rp.y - 30,
    life: 1.0,
    vy: -30
  };
  collectionEffects.push(effect);
}

function showCoinsAddedEffect(coins) {
  // Create floating text effect for coins added from admin panel
  const me = players[myId];
  if (!me) return;
  const rp = renderPos[myId] || { x: me.x, y: me.y };
  const effect = {
    text: `+${coins} 🪙`,
    x: rp.x,
    y: rp.y - 30,
    life: 1.5,
    vy: -30,
    color: '#FFD700' // Gold color for coins
  };
  collectionEffects.push(effect);
}

function showCoinsCollectionEffect(coins) {
  // Create floating text effect for coins collected from map
  const me = players[myId];
  if (!me) return;
  const rp = renderPos[myId] || { x: me.x, y: me.y };
  const effect = {
    text: `+${coins} 🪙`,
    x: rp.x,
    y: rp.y - 30,
    life: 1.0,
    vy: -30,
    color: '#FFD700' // Gold color for coins
  };
  collectionEffects.push(effect);
}

const collectionEffects = []; // { text, x, y, life, vy }

// חלונית קופצת כאשר מנהל מוסיף לי מטבעות
let adminGiftOverlay = null;
function showAdminGiftNotice(amount, fromName) {
  if (adminGiftOverlay) {
    adminGiftOverlay.remove();
    adminGiftOverlay = null;
  }
  adminGiftOverlay = document.createElement('div');
  adminGiftOverlay.className = 'adminGiftOverlay';
  const win = document.createElement('div');
  win.className = 'adminGiftWindow';

  const header = document.createElement('div');
  header.className = 'adminGiftHeader';
  const title = document.createElement('div');
  title.className = 'title';
  title.textContent = 'מזל טוב!';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'closeBtn';
  closeBtn.textContent = '✕';
  closeBtn.addEventListener('click', () => {
    adminGiftOverlay.remove();
    adminGiftOverlay = null;
  });
  header.appendChild(title);
  header.appendChild(closeBtn);

  const body = document.createElement('div');
  body.className = 'adminGiftBody';
  const msg = document.createElement('p');
  msg.textContent = `מזל טוב! קיבלת ${amount} מטבעות ממנהל.`;
  const hint = document.createElement('p');
  hint.className = 'hint';
  hint.textContent = `מנהל (${fromName || 'מנהל'}) שלח לך את המתנה הזאת. אפשר להשתמש במטבעות בחנות כדי לקנות חפצים מיוחדים.`;
  body.appendChild(msg);
  body.appendChild(hint);

  win.appendChild(header);
  win.appendChild(body);
  adminGiftOverlay.appendChild(win);
  document.body.appendChild(adminGiftOverlay);

  adminGiftOverlay.addEventListener('click', (e) => {
    if (e.target === adminGiftOverlay) {
      adminGiftOverlay.remove();
      adminGiftOverlay = null;
    }
  });
}

// Leaderboard panel controls
if (leaderboardBtn) {
  leaderboardBtn.addEventListener('click', () => {
    leaderboardPanel.classList.add('open');
    leaderboardPanel.setAttribute('aria-hidden', 'false');
    socket.emit('leaderboard:request');
  });
}
if (closeLeaderboard) {
  closeLeaderboard.addEventListener('click', () => {
    leaderboardPanel.classList.remove('open');
    leaderboardPanel.setAttribute('aria-hidden', 'true');
  });
}
document.addEventListener('click', (e) => {
  if (leaderboardPanel && !leaderboardPanel.contains(e.target) && e.target !== leaderboardBtn) {
    leaderboardPanel.classList.remove('open');
    leaderboardPanel.setAttribute('aria-hidden', 'true');
  }
});

// Simple admin dashboard (local only, with basic "secret" prompt)
function renderAdminPanel() {
  if (!adminPanel || !adminStats || !adminPlayers) return;

  const me = players[myId];
  const playerCount = Object.keys(players).length;
  const collectibleCount = Object.keys(collectibles).length;
  const speed = world && typeof world.speed === 'number' ? world.speed : '—';

  adminStats.innerHTML = `
    <div><strong>שחקנים מחוברים:</strong> ${playerCount}</div>
    <div><strong>אוספים במפה:</strong> ${collectibleCount}</div>
    <div><strong>גודל עולם:</strong> ${world.width} × ${world.height}</div>
    <div><strong>מהירות שחקן (שרת):</strong> ${speed}</div>
    ${me ? `<div class="meLine"><strong>את/ה:</strong> ${me.name || 'שחקן'} (מטבעות: ${me.coins || 0})</div>` : ''}
  `;

  // כפתורי קיצור להוספת מטבעות לעצמי ישירות מהכותרת
  if (me) {
    const selfControls = document.createElement('div');
    selfControls.style.marginTop = '6px';
    selfControls.style.display = 'flex';
    selfControls.style.gap = '6px';

    const add50 = document.createElement('button');
    add50.type = 'button';
    add50.textContent = '+50 🪙 לעצמי';
    add50.className = 'adminSelfCoinsBtn';
    add50.addEventListener('click', () => {
      // עדכון מקומי מהיר
      const mePlayer = players[myId];
      if (!mePlayer) return;
      mePlayer.coins = (mePlayer.coins || 0) + 50;
      updateScoreDisplay();
      showCoinsAddedEffect(50);
      renderAdminPanel();
      socket.emit('admin:addCoins', { targetId: myId, amount: 50 });
    });

    const add500 = document.createElement('button');
    add500.type = 'button';
    add500.textContent = '+500 🪙 לעצמי';
    add500.className = 'adminSelfCoinsBtn';
    add500.addEventListener('click', () => {
      const mePlayer = players[myId];
      if (!mePlayer) return;
      mePlayer.coins = (mePlayer.coins || 0) + 500;
      updateScoreDisplay();
      showCoinsAddedEffect(500);
      renderAdminPanel();
      socket.emit('admin:addCoins', { targetId: myId, amount: 500 });
    });

    selfControls.appendChild(add50);
    selfControls.appendChild(add500);
    adminStats.appendChild(selfControls);
  }

  adminPlayers.innerHTML = '';
  if (playerCount === 0) {
    const empty = document.createElement('div');
    empty.textContent = 'אין שחקנים מחוברים כרגע.';
    empty.style.color = '#888';
    adminPlayers.appendChild(empty);
    return;
  }

  Object.values(players).forEach(p => {
    const row = document.createElement('div');
    row.className = 'adminPlayerRow' + (p.id === myId ? ' me' : '');

    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = p.name || 'שחקן';

    const id = document.createElement('div');
    id.className = 'id';
    id.textContent = p.id;

    const score = document.createElement('div');
    score.className = 'score';
  score.textContent = `${p.coins || 0} 🪙`;

    const controls = document.createElement('div');
    controls.className = 'controls';

    // כפתור כוכב מנהל – רלוונטי רק לעצמי (אבל כולם רואים את הכוכב במשחק)
    if (p.id === myId) {
      const starBtn = document.createElement('button');
      starBtn.type = 'button';
      const starred = !!p.isStarred;
      starBtn.textContent = starred ? '⭐' : '☆';
      starBtn.title = 'לבוש כוכב מנהל (כוכב שיופיע לכולם)';
      if (starred) starBtn.classList.add('is-on');
      starBtn.addEventListener('click', () => {
        const player = players[p.id];
        if (!player) return;
        const next = !player.isStarred;
        player.isStarred = next;        // עדכון מקומי כדי שהכפתור והכוכב יגיבו מיד
        renderAdminPanel();
        socket.emit('admin:setFlags', { targetId: p.id, isStarred: next });
      });
      controls.appendChild(starBtn);
    }

    const invisBtn = document.createElement('button');
    invisBtn.type = 'button';
    invisBtn.textContent = p.isInvisible ? '👻' : '👁️';
    invisBtn.title = 'הפוך לבלתי נראה לשחקנים רגילים';
    if (p.isInvisible) invisBtn.classList.add('is-on');
    invisBtn.addEventListener('click', () => {
      const player = players[p.id];
      if (!player) return;
      const nextInv = !player.isInvisible;
      player.isInvisible = nextInv;     // עדכון מקומי מיידי
      renderAdminPanel();
      socket.emit('admin:setFlags', { targetId: p.id, isInvisible: nextInv });
    });

    controls.appendChild(invisBtn);

    // כפתור להוספת מטבעות - עם תפריט נפתח
    const addCoinsContainer = document.createElement('div');
    addCoinsContainer.className = 'adminAddCoinsContainer';
    
    const addCoinsBtn = document.createElement('button');
    addCoinsBtn.type = 'button';
    addCoinsBtn.textContent = '🪙+';
    addCoinsBtn.title = 'הוסף מטבעות לשחקן';
    addCoinsBtn.className = 'adminAddCoinsBtn';
    
    const addCoinsMenu = document.createElement('div');
    addCoinsMenu.className = 'adminAddCoinsMenu';
    addCoinsMenu.style.display = 'none';
    
    // כפתורים מהירים
    const quickAmounts = [10, 50, 100, 500];
    quickAmounts.forEach(amt => {
      const quickBtn = document.createElement('button');
      quickBtn.type = 'button';
      quickBtn.textContent = `+${amt}`;
      quickBtn.className = 'adminAddCoinsQuickBtn';
      quickBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        addCoinsToPlayer(p.id, amt);
        addCoinsMenu.style.display = 'none';
      });
      addCoinsMenu.appendChild(quickBtn);
    });
    
    // כפתור להזנה ידנית
    const customBtn = document.createElement('button');
    customBtn.type = 'button';
    customBtn.textContent = 'הזן סכום...';
    customBtn.className = 'adminAddCoinsCustomBtn';
    customBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      addCoinsMenu.style.display = 'none';
      const amount = prompt(`כמה מטבעות להוסיף ל-${p.name || 'שחקן'}?`, '10');
      if (amount === null) return;
      const num = parseInt(amount, 10);
      if (isNaN(num) || num <= 0) {
        alert('אנא הכנס מספר חיובי');
        return;
      }
      addCoinsToPlayer(p.id, num);
    });
    addCoinsMenu.appendChild(customBtn);
    
    addCoinsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const isVisible = addCoinsMenu.style.display !== 'none';
      addCoinsMenu.style.display = isVisible ? 'none' : 'block';
    });
    
    // סגור תפריט כשלוחצים מחוץ לו
    document.addEventListener('click', (e) => {
      if (!addCoinsContainer.contains(e.target)) {
        addCoinsMenu.style.display = 'none';
      }
    });
    
    addCoinsContainer.appendChild(addCoinsBtn);
    addCoinsContainer.appendChild(addCoinsMenu);
    controls.appendChild(addCoinsContainer);
    
    // פונקציה להוספת מטבעות עם אנימציה
    function addCoinsToPlayer(playerId, amount) {
      const player = players[playerId];
      if (!player) return;
      
      // עדכון מקומי מיידי (optimistic update)
      const oldCoins = player.coins || 0;
      player.coins = oldCoins + amount;
      
      // עדכן תצוגה
      if (player.id === myId) {
        updateScoreDisplay();
        // אנימציה ויזואלית
        showCoinsAddedEffect(amount);
      }
      
      // עדכן את הפאנל מיד
      renderAdminPanel();
      
      // שלח לשרת
      socket.emit('admin:addCoins', { targetId: playerId, amount: amount });
    }
    row.appendChild(name);
    row.appendChild(id);
    row.appendChild(score);
    row.appendChild(controls);
    adminPlayers.appendChild(row);
  });
}

if (adminBtn && adminPanel) {
  adminBtn.addEventListener('click', () => {
    if (!isAdmin) {
      const code = prompt('הכנס קוד מנהל:');
      // בדיקה מול קוד מנהל סודי שמוגדר בתוך הקוד (ניתן לשנות שם ידנית)
      const ADMIN_SECRET = 'lior8642';
      if (code !== ADMIN_SECRET) {
        alert('קוד שגוי');
        return;
      }
      isAdmin = true;
      // ברגע שהופכים למנהל – בקש מהשרת לפתוח את כל פריטי החנות בחינם
      socket.emit('admin:unlockAllItems');
    }
    renderAdminPanel();
    adminPanel.classList.add('open');
    adminPanel.setAttribute('aria-hidden', 'false');
  });
}

if (closeAdmin && adminPanel) {
  closeAdmin.addEventListener('click', () => {
    adminPanel.classList.remove('open');
    adminPanel.setAttribute('aria-hidden', 'true');
  });
}

document.addEventListener('click', (e) => {
  if (
    adminPanel &&
    adminPanel.classList.contains('open') &&
    !adminPanel.contains(e.target) &&
    e.target !== adminBtn
  ) {
    adminPanel.classList.remove('open');
    adminPanel.setAttribute('aria-hidden', 'true');
  }
});

// Drawing helpers for a simple humanoid sprite
function roundedRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, Math.abs(w)/2, Math.abs(h)/2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function drawHumanoid(x, y, isMe, color, phase, amp, scale = 1, clothes = {}) {
  const s = scale;
  // Shadow
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.beginPath();
  ctx.ellipse(x, y + 14*s, 14*s, 6*s, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Cape (Behind everything)
  if (clothes && clothes.cape === 'MagicCape') {
    ctx.save();
    ctx.translate(x, y + Math.sin(phase*2)*2*s);
    ctx.fillStyle = '#9370db'; // Purple
    ctx.beginPath();
    ctx.moveTo(-6*s, -8*s);
    ctx.lineTo(6*s, -8*s);
    ctx.lineTo(8*s + Math.sin(phase)*4*s, 16*s);
    ctx.lineTo(-8*s + Math.sin(phase)*4*s, 16*s);
    ctx.fill();
    ctx.restore();
  }

  // Bobbing while walking
  const bob = Math.sin(phase * 2) * 1.5 * amp * s;

  ctx.save();
  ctx.translate(x, y + bob);

  // Torso (fixed orientation)
  ctx.fillStyle = color || '#6cf';
  ctx.strokeStyle = isMe ? '#fff' : '#222';
  ctx.lineWidth = (isMe ? 2.5 : 1.5) * s;
  roundedRect(ctx, -10*s, -8*s, 20*s, 18*s, 5*s);
  ctx.fill();
  ctx.stroke();

  // Head
  ctx.beginPath();
  ctx.fillStyle = '#ddd';
  ctx.strokeStyle = isMe ? '#fff' : '#222';
  ctx.lineWidth = (isMe ? 2 : 1.2) * s;
  ctx.arc(0, -16*s, 7*s, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Hat/Helmet
  if (clothes && clothes.hat === 'DiamondHelmet') {
    ctx.fillStyle = '#0ff'; // Cyan
    ctx.strokeStyle = '#008b8b';
    ctx.lineWidth = 2*s;
    ctx.beginPath();
    ctx.arc(0, -17*s, 8*s, Math.PI, 0); // Dome
    ctx.lineTo(8*s, -12*s); // Side
    ctx.lineTo(-8*s, -12*s); // Side
    ctx.fill();
    ctx.stroke();
    // Shine
    ctx.fillStyle = '#e0ffff';
    ctx.beginPath(); ctx.arc(-3*s, -20*s, 2*s, 0, Math.PI*2); ctx.fill();
  } 
  // Default Hair if no helmet covering top (simple condition for now, helmet covers hair)
  else {
    // Hair (simple cap + fringe)
    ctx.fillStyle = '#3a2a1a';
    ctx.beginPath();
    ctx.arc(0, -17*s, 7*s, Math.PI, 0);
    ctx.fill();
    ctx.lineWidth = 1.5*s;
    ctx.strokeStyle = '#2a1d12';
    ctx.beginPath(); ctx.moveTo(-3*s, -16*s); ctx.lineTo(-1*s, -14*s); ctx.stroke();
    ctx.beginPath(); ctx.moveTo( 0*s, -16*s); ctx.lineTo( 0*s, -14*s); ctx.stroke();
    ctx.beginPath(); ctx.moveTo( 3*s, -16*s); ctx.lineTo( 1*s, -14*s); ctx.stroke();
  }

  // Eyes
  ctx.fillStyle = '#111';
  ctx.beginPath(); ctx.arc(-2.5*s, -17*s, 1.2*s, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc( 2.5*s, -17*s, 1.2*s, 0, Math.PI * 2); ctx.fill();

  // Arms swing (opposite to legs)
  const armSwing = Math.sin(phase + Math.PI) * 4 * amp * s;
  ctx.lineWidth = 3*s;
  ctx.strokeStyle = '#ccc';
  
  // Left Arm
  ctx.beginPath(); ctx.moveTo(-10*s, -2*s); ctx.lineTo(-16*s, -0 + armSwing); ctx.stroke();
  // Right Arm
  ctx.beginPath(); ctx.moveTo( 10*s, -2*s); ctx.lineTo( 16*s, -0 - armSwing); ctx.stroke();

  // Held Items (Hand)
  if (clothes && clothes.hand === 'SwordOfFire') {
    ctx.save();
    // Attach to right hand (which is at 16*s, -0 - armSwing relative to torso center)
    // Actually let's simplify and put it at the end of the arm line
    ctx.translate(16*s, -0 - armSwing);
    ctx.rotate(-Math.PI/4 + armSwing * 0.1); // Point forward/up
    
    // Hilt
    ctx.lineWidth = 2*s;
    ctx.strokeStyle = '#444';
    ctx.beginPath(); ctx.moveTo(0, 2*s); ctx.lineTo(0, -2*s); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-2*s, 0); ctx.lineTo(2*s, 0); ctx.stroke();
    
    // Blade (Fire)
    ctx.fillStyle = '#ff4500'; // OrangeRed
    ctx.beginPath();
    ctx.moveTo(-1*s, -2*s);
    ctx.lineTo(1*s, -2*s);
    ctx.lineTo(0, -14*s);
    ctx.fill();
    
    // Glow
    ctx.shadowColor = '#ffd700';
    ctx.shadowBlur = 5*s;
    ctx.strokeStyle = '#ffa500';
    ctx.stroke();
    ctx.restore();
  }

  // Offhand Items (Shield)
  if (clothes && clothes.offhand === 'GoldShield') {
    ctx.save();
    // Attach to left hand
    ctx.translate(-16*s, -0 + armSwing);
    
    ctx.fillStyle = '#ffd700';
    ctx.strokeStyle = '#daa520';
    ctx.lineWidth = 1.5*s;
    
    ctx.beginPath();
    ctx.arc(0, 4*s, 6*s, 0, Math.PI*2);
    ctx.fill();
    ctx.stroke();
    
    // Detail
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(0, 4*s, 2*s, 0, Math.PI*2); ctx.fill();
    
    ctx.restore();
  }

  // Legs walking animation
  const leftAng = Math.sin(phase) * 0.5 * amp;
  const rightAng = Math.sin(phase + Math.PI) * 0.5 * amp;
  ctx.lineWidth = 4*s;
  ctx.strokeStyle = '#bbb';
  // Left leg
  ctx.save();
  ctx.translate(-5*s, 10*s);
  ctx.rotate(leftAng);
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, (8 + amp * 2) * s); ctx.stroke();
  ctx.restore();
  // Right leg
  ctx.save();
  ctx.translate(5*s, 10*s);
  ctx.rotate(rightAng);
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, (8 + amp * 2) * s); ctx.stroke();
  ctx.restore();

  ctx.restore();
}

// Rendering
function draw() {
  requestAnimationFrame(draw);
  const now = performance.now();
  // הגבל את dt כדי למנוע קפיצות גדולות (nap / מעבר טאב) שגורמות לרעידות
  let dt = (now - (lastTime || now)) / 1000;
  if (dt > 0.05) dt = 0.05;
  lastTime = now;
  const me = players[myId];
  const rme = me ? (renderPos[myId] || { x: me.x, y: me.y }) : null;
  const cx = rme ? rme.x : world.width / 2;
  const cy = rme ? rme.y : world.height / 2;

  // עדכון זום חלק לכיוון היעד (zoom smoothing)
  if (CAMERA.targetZoom && CAMERA.targetZoom !== CAMERA.zoom) {
    const zoomLerp = 1 - Math.exp(-10 * dt); // מספר גדול יותר = התאמה מהירה יותר
    CAMERA.zoom += (CAMERA.targetZoom - CAMERA.zoom) * zoomLerp;
  }

  // Clear
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Camera transform (world -> screen)
  const zoom = CAMERA.zoom;
  const viewW = canvas.width / zoom;
  const viewH = canvas.height / zoom;
  const left = cx - viewW / 2;
  const top = cy - viewH / 2;

  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.scale(zoom, zoom);
  ctx.translate(-cx, -cy);

  // רקע בסיסי - דשא ירוק נעים
  const bgGradient = ctx.createLinearGradient(0, 0, 0, world.height);
  bgGradient.addColorStop(0, '#88d86b');   // ירוק בהיר למעלה
  bgGradient.addColorStop(1, '#52a641');   // ירוק כהה למטה
  ctx.fillStyle = bgGradient;
  ctx.fillRect(0, 0, world.width, world.height);

  // אזורי נוי – שבילים ו"אזורי פארק" פשוטים
  ctx.save();
  const pathWidth = 80;
  ctx.fillStyle = '#c9a16b'; // שביל חום-זהוב
  // שביל אופקי באמצע העולם
  ctx.fillRect(0, world.height / 2 - pathWidth / 2, world.width, pathWidth);
  // שביל אנכי באמצע העולם
  ctx.fillRect(world.width / 2 - pathWidth / 2, 0, pathWidth, world.height);

  // "אגם" קטן בפינה אחת
  ctx.fillStyle = '#4aa3ff';
  const lakeRadius = 140;
  ctx.beginPath();
  ctx.arc(world.width * 0.2, world.height * 0.25, lakeRadius, 0, Math.PI * 2);
  ctx.fill();

  // אזור חול/חוף ליד האגם
  ctx.fillStyle = 'rgba(230, 210, 150, 0.9)';
  ctx.beginPath();
  ctx.arc(world.width * 0.2 + 40, world.height * 0.25 + 30, lakeRadius * 0.9, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // מרקם דשא עדין עם שוני בין "מרובעים"
  const TILE = 64;
  const startX = Math.floor(left / TILE) * TILE;
  const startY = Math.floor(top / TILE) * TILE;
  const endX = left + viewW + TILE;
  const endY = top + viewH + TILE;

  for (let x = startX; x < endX; x += TILE) {
    for (let y = startY; y < endY; y += TILE) {
      const ix = Math.floor(x / TILE);
      const iy = Math.floor(y / TILE);

      // רעש פשוט כדי לקבל גוונים שונים של דשא
      const noise = Math.sin(ix * 0.7) * Math.cos(iy * 0.6);
      let grassColor;
      if (noise > 0.4) {
        grassColor = 'rgba(140, 210, 90, 0.65)'; // דשא בהיר
      } else if (noise > 0) {
        grassColor = 'rgba(115, 190, 80, 0.7)';
      } else if (noise > -0.4) {
        grassColor = 'rgba(95, 170, 70, 0.7)';
      } else {
        grassColor = 'rgba(80, 150, 60, 0.75)'; // דשא כהה
      }
      ctx.fillStyle = grassColor;
      ctx.fillRect(x, y, TILE, TILE);

      // פרחים קטנים פה ושם
      const hash = (ix * 73856093) ^ (iy * 19349663);
      const flowerChance = hash & 15; // 0-15
      if (flowerChance === 0) {
        const fx = x + (hash % TILE);
        const fy = y + ((hash >> 4) % TILE);
        ctx.fillStyle = '#ffef5b';
        ctx.beginPath();
        ctx.arc(fx, fy, 2.5, 0, Math.PI * 2);
        ctx.fill();
      } else if (flowerChance === 1) {
        const fx = x + (hash % TILE);
        const fy = y + ((hash >> 4) % TILE);
        ctx.fillStyle = '#ff6ba8';
        ctx.beginPath();
        ctx.arc(fx, fy, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // World bounds with glow
  ctx.save();
  ctx.strokeStyle = 'rgba(120,160,255,0.35)';
  ctx.lineWidth = 8 / zoom; // keep roughly constant on screen
  ctx.shadowColor = 'rgba(80,120,255,0.4)';
  ctx.shadowBlur = 12 / zoom;
  ctx.strokeRect(0, 0, world.width, world.height);
  ctx.restore();

  // Draw collectibles
  const collectibleAnimTime = now * 0.002;
  for (const id in collectibles) {
    const c = collectibles[id];
    const typeInfo = collectibleTypes[c.type];
    if (!typeInfo) continue;
    
    // Animated floating effect
    const floatY = c.y + Math.sin(collectibleAnimTime * 2 + c.x * 0.01) * 3;
    const pulse = 1 + Math.sin(collectibleAnimTime * 3 + c.x * 0.01) * 0.15;
    const radius = typeInfo.radius * pulse;
    
    ctx.save();
    // Glow
    ctx.shadowColor = typeInfo.color;
    ctx.shadowBlur = 8 / zoom;
    // Main circle
    ctx.fillStyle = typeInfo.color;
    ctx.globalAlpha = 0.9;
    ctx.beginPath();
    ctx.arc(c.x, floatY, radius, 0, Math.PI * 2);
    ctx.fill();
    // Icon
    ctx.font = `${(radius * 1.2) / zoom}px Arial`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fff';
    ctx.globalAlpha = 1;
    ctx.fillText(typeInfo.icon, c.x, floatY);
    ctx.restore();
  }

  // Target marker (only my client knows it)
  if (currentTarget) {
    const t = performance.now() * 0.003;
    const r = 12 + Math.sin(t) * 3;
    ctx.save();
    ctx.strokeStyle = 'rgba(120,200,255,0.9)';
    ctx.lineWidth = 2 / zoom;
    ctx.beginPath(); ctx.arc(currentTarget.x, currentTarget.y, r, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(currentTarget.x - r - 4, currentTarget.y); ctx.lineTo(currentTarget.x + r + 4, currentTarget.y); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(currentTarget.x, currentTarget.y - r - 4); ctx.lineTo(currentTarget.x, currentTarget.y + r + 4); ctx.stroke();
    ctx.restore();
  }

  // Draw players
  for (const id in players) {
    const p = players[id];

    // Invisible players: מוסתרים לשחקנים אחרים, אבל הבעלים עצמו עדיין רואה את עצמו
    if (p.isInvisible && id !== myId) {
      continue;
    }

    // Smooth render position towards latest server position
    const rp = renderPos[id] || { x: p.x, y: p.y };
    const alpha = 1 - Math.exp(-SMOOTHING * dt);
    rp.x += (p.x - rp.x) * alpha;
    rp.y += (p.y - rp.y) * alpha;
    renderPos[id] = rp;

    // Movement for animation based on smoothed motion
    const lp = lastPos[id] || { x: rp.x, y: rp.y };
    const vx = rp.x - lp.x;
    const vy = rp.y - lp.y;
    const speed = Math.hypot(vx, vy);
    const moving = speed > 0.01;
    const freq = moving ? 6 * (0.6 + Math.min(speed * 60, 6) / 6) : 0; // scale a bit
    walkPhase[id] = (walkPhase[id] || 0) + freq * dt;
    const phase = walkPhase[id] || 0;
    const amp = moving ? Math.min(speed * 8, 1) : 0; // from smoothed px/frame to amplitude

    drawHumanoid(rp.x, rp.y, id === myId, p.color, phase, amp, PLAYER_SCALE, p.clothes);

    // Name label – מתחת לדמות (לא מעל הראש)
    ctx.font = `${14/zoom}px system-ui, Arial`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#eee';
    const nameY = rp.y + 30 * PLAYER_SCALE; // קצת מתחת לרגליים
    ctx.fillText(p.name || 'שחקן', rp.x, nameY);

    // Admin star מתחת לשם – כוכב צהוב שכולם רואים כאשר isStarred true
    // משתמשים ב-rp (smoothed position) כדי שהכוכב יזוז חלק עם השחקן
    if (p.isStarred) {
      ctx.save();
      ctx.font = `${16/zoom}px system-ui, Arial`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#FFD700';
      // הכוכב מצויר מתחת לשם השחקן
      const starY = nameY + 16/zoom;
      ctx.fillText('⭐', rp.x, starY);
      ctx.restore();
    }

    // Speech bubble if any
    const b = bubbles[id];
    // בועה מעל השחקן נשארת עד 7 שניות ואז נעלמת
    if (b) {
      if (now - b.ts < 7000) {
        drawSpeechBubble(rp.x, rp.y - 36 * PLAYER_SCALE, b.text, zoom);
      } else {
        // מחק בועות ישנות כדי שלא יישארו בזיכרון
        delete bubbles[id];
      }
    }

    // Save last smoothed pos for next frame
    lastPos[id] = { x: rp.x, y: rp.y };
  }

  // Draw collection effects (floating +points text)
  for (let i = collectionEffects.length - 1; i >= 0; i--) {
    const eff = collectionEffects[i];
    eff.life -= dt * 1.5;
    eff.y += eff.vy * dt;
    eff.vy *= 0.95;
    if (eff.life <= 0) {
      collectionEffects.splice(i, 1);
      continue;
    }
    ctx.save();
    ctx.font = `${20/zoom}px system-ui, Arial`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // תמוך בצבע מותאם אישית (למטבעות) או צבע ברירת מחדל (לניקוד)
    const baseColor = eff.color || '#FFD700'; // ברירת מחדל: זהב
    const r = parseInt(baseColor.slice(1, 3), 16);
    const g = parseInt(baseColor.slice(3, 5), 16);
    const b = parseInt(baseColor.slice(5, 7), 16);
    ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${eff.life})`;
    ctx.strokeStyle = `rgba(0, 0, 0, ${eff.life * 0.5})`;
    ctx.lineWidth = 2 / zoom;
    ctx.strokeText(eff.text, eff.x, eff.y);
    ctx.fillText(eff.text, eff.x, eff.y);
    ctx.restore();
  }

  ctx.restore();

  // Subtle vignette light to add depth (screen space)
  const grd = ctx.createRadialGradient(canvas.width/2, canvas.height/2, 50, canvas.width/2, canvas.height/2, Math.max(canvas.width, canvas.height)/1.15);
  grd.addColorStop(0, 'rgba(255,255,255,0.05)');
  grd.addColorStop(1, 'rgba(0,0,0,0.45)');
  ctx.fillStyle = grd;
  ctx.fillRect(0,0,canvas.width,canvas.height);
}
requestAnimationFrame(draw);

// Mouse wheel zoom in/out (מוגבל: אפשר טיפה להתרחק, ועד פי 3 להתקרב פנימה)
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  const factor = e.deltaY > 0 ? 0.9 : 1.1;
  // מינימום זום החוצה 0.9 (עוד יותר קרוב לדמות), מקסימום זום פנימה 3
  const newZoom = Math.max(0.9, Math.min(3, CAMERA.targetZoom * factor));
  CAMERA.targetZoom = parseFloat(newZoom.toFixed(3));
}, { passive: false });
