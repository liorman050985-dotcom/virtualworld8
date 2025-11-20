const express = require('express');
const path = require('path');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

const PORT = process.env.PORT || 8000;

app.use(express.static(__dirname));
// Explicit root route to ensure '/' serves index.html on some hosts
app.get('/', (_req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

// World configuration: player movement speed (higher = faster)
const WORLD = { width: 2000, height: 2000, speed: 12 };
const players = {}; // socketId -> { id, x, y, name, color, clothes, score, coins, isInvisible, isStarred }
const collectibles = {}; // id -> { id, x, y, type, value }
let collectibleIdCounter = 0;

// Simple allowed catalog for clothes keys per slot
const CATALOG = {
  shirt: ['shirt_blue','shirt_green','shirt_red','shirt_hoodie'],
  pants: ['pants_blue','pants_black','pants_jeans'],
  shoes: ['shoes_white','shoes_red','shoes_boots']
};

const SHOP_ITEMS = {
  'SwordOfFire': { cost: 500, name: 'חרב אש', slot: 'hand' },
  'GoldShield': { cost: 300, name: 'מגן זהב', slot: 'offhand' },
  'DiamondHelmet': { cost: 1000, name: 'קסדת יהלום', slot: 'hat' },
  'MagicCape': { cost: 400, name: 'גלימת קסם', slot: 'cape' }
};

function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }

// Collectible types
// coin - מטבעות זהב בלבד (לפחות 50 מטבעות כל אחד, בלי ניקוד)
const COLLECTIBLE_TYPES = {
  coin: { value: 50, icon: '🪙', color: '#FFD700', radius: 8, givesCoins: true, givesScore: false }
};

// Spawn collectibles
function spawnCollectible() {
  const types = Object.keys(COLLECTIBLE_TYPES);
  const type = types[Math.floor(Math.random() * types.length)];
  const id = `collectible_${collectibleIdCounter++}`;
  collectibles[id] = {
    id,
    x: Math.random() * WORLD.width,
    y: Math.random() * WORLD.height,
    type,
    value: COLLECTIBLE_TYPES[type].value
  };
  io.emit('collectible:spawn', collectibles[id]);
}

// Initialize collectibles (spawn 30 at start)
for (let i = 0; i < 30; i++) {
  spawnCollectible();
}

// Spawn new collectibles periodically
setInterval(() => {
  const count = Object.keys(collectibles).length;
  if (count < 30) {
    spawnCollectible();
  }
}, 3000); // Spawn every 3 seconds if below threshold

// Check for collection
function checkCollection(playerId) {
  const p = players[playerId];
  if (!p) return;
  
  const COLLECTION_RADIUS = 25;
  for (const id in collectibles) {
    const c = collectibles[id];
    const dist = Math.hypot(c.x - p.x, c.y - p.y);
    if (dist < COLLECTION_RADIUS) {
      // Collected!
      // וודא שהמטבעות תמיד מספרים לפני הוספה
      if (p.coins === undefined || p.coins === null) p.coins = 0;

      // רק מטבעות זהב שמוסיפים Coins, בלי ניקוד בכלל
      const typeInfo = COLLECTIBLE_TYPES[c.type];
      if (typeInfo && typeInfo.givesCoins) {
        p.coins = p.coins + c.value;
      }
      
      delete collectibles[id];
      // שלח עדכון מלא של השחקן כדי שהמטבעות יתעדכנו נכון
      const updateData = {
        id: p.id,
        x: p.x,
        y: p.y,
        name: p.name,
        color: p.color,
        clothes: p.clothes || { shirt: null, pants: null, shoes: null },
        // משאירים score קיים אבל לא משתמשים בו יותר
        score: p.score,
        coins: p.coins,
        isInvisible: p.isInvisible || false,
        isStarred: p.isStarred || false
      };
      // שלח עדכון מלא של השחקן
      if (p.isInvisible) {
        const targetSocket = io.sockets.sockets.get(playerId);
        if (targetSocket) targetSocket.emit('player:update', updateData);
      } else {
        io.emit('player:update', updateData);
      }
      // שלח את סוג האוסף שנאסף כדי שהלקוח יידע מה להציג
      io.emit('collectible:collected', { 
        collectibleId: id, 
        playerId, 
        score: p.score, 
        coins: p.coins,
        collectibleType: c.type, // סוג האוסף שנאסף
        value: c.value // הערך של האוסף
      });
      io.emit('leaderboard:update', getLeaderboard());
      // Spawn new one
      setTimeout(() => spawnCollectible(), 500);
      break;
    }
  }
}

// Get leaderboard
function getLeaderboard() {
  return Object.values(players)
    // דירוג לפי כמות מטבעות (לא ניקוד)
    .sort((a, b) => (b.coins || 0) - (a.coins || 0))
    .slice(0, 10)
    .map(p => ({ id: p.id, name: p.name, coins: p.coins || 0 }));
}

io.on('connection', (socket) => {
  const spawn = {
    id: socket.id,
    x: Math.floor(Math.random() * WORLD.width),
    y: Math.floor(Math.random() * WORLD.height),
    color: `hsl(${Math.floor(Math.random() * 360)}, 80%, 60%)`,
    name: 'שחקן',
    clothes: { shirt: null, pants: null, shoes: null },
    score: 0,
    coins: 0,
    inventory: [],
    isInvisible: false,
    isStarred: false
  };
  players[socket.id] = spawn;

    // שלח init עם כל השחקנים (כולל בלתי נראים) - הלקוח יסתיר אותם בעצמו
  socket.emit('init', { 
    id: socket.id, 
    players, 
    world: WORLD, 
    catalog: CATALOG,
    shopItems: SHOP_ITEMS,
    collectibles,
    collectibleTypes: COLLECTIBLE_TYPES,
    leaderboard: getLeaderboard()
  });
  // שלח player:join רק אם השחקן לא בלתי נראה
  if (!spawn.isInvisible) {
    socket.broadcast.emit('player:join', spawn);
  }

  socket.on('player:updateName', (name) => {
    if (typeof name === 'string' && players[socket.id]) {
      const p = players[socket.id];
      p.name = name.substring(0, 20);
      // וודא שהמטבעות והניקוד תמיד נשמרים
      if (p.coins === undefined || p.coins === null) p.coins = 0;
      if (p.score === undefined || p.score === null) p.score = 0;
      // שלח עדכון עם כל השדות (כולל coins, score)
      const updateData = {
        id: p.id,
        x: p.x,
        y: p.y,
        name: p.name,
        color: p.color,
        clothes: p.clothes || { shirt: null, pants: null, shoes: null },
        score: p.score,
        coins: p.coins,
        isInvisible: p.isInvisible || false,
        isStarred: p.isStarred || false
      };
      // אם השחקן בלתי נראה, שלח עדכון רק לבעלים עצמו, אחרת לכולם
      if (p.isInvisible) {
        socket.emit('player:update', updateData);
      } else {
        io.emit('player:update', updateData);
      }
    }
  });

  // Move toward mouse target sent by client, limited by speed per tick
  socket.on('player:moveTo', (target) => {
    const p = players[socket.id];
    if (!p) return;
    if (!target || typeof target.x !== 'number' || typeof target.y !== 'number') return;
    const tx = clamp(target.x, 0, WORLD.width);
    const ty = clamp(target.y, 0, WORLD.height);
    const dx = tx - p.x;
    const dy = ty - p.y;
    const dist = Math.hypot(dx, dy);
    if (dist <= 0.0001) return;
    const step = Math.min(WORLD.speed, dist);
    p.x = clamp(p.x + (dx / dist) * step, 0, WORLD.width);
    p.y = clamp(p.y + (dy / dist) * step, 0, WORLD.height);
    // וודא שהמטבעות והניקוד תמיד נשמרים - אל תאפס אותם אם הם כבר קיימים!
    // רק אם הם באמת undefined/null, הגדר אותם ל-0
    if (p.coins === undefined || p.coins === null) {
      p.coins = 0;
    }
    if (p.score === undefined || p.score === null) {
      p.score = 0;
    }
    // שלח עדכון עם כל השדות (כולל isStarred, isInvisible, coins, score)
    // חשוב: שלח את הערך האמיתי של המטבעות והניקוד (לא 0 אם יש ערך אחר)
    const updateData = {
      id: p.id,
      x: p.x,
      y: p.y,
      name: p.name,
      color: p.color,
      clothes: p.clothes || { shirt: null, pants: null, shoes: null },
      score: p.score, // שלח את הערך האמיתי
      coins: p.coins, // שלח את הערך האמיתי
      isInvisible: p.isInvisible || false,
      isStarred: p.isStarred || false
    };
    // אם השחקן בלתי נראה, שלח עדכון רק לבעלים עצמו, אחרת לכולם
    if (p.isInvisible) {
      socket.emit('player:update', updateData);
    } else {
      io.emit('player:update', updateData);
    }
    // Check for collection after movement
    checkCollection(socket.id);
  });

  // Equip clothing slot (shirt/pants/shoes)
  socket.on('player:equip', (payload) => {
    const p = players[socket.id];
    if (!p || !payload) return;
    const slot = String(payload.slot || '');
    const itemId = String(payload.itemId || '');

    // Handle shop items (hand, offhand, hat, cape)
    if (['hand', 'offhand', 'hat', 'cape'].includes(slot)) {
      // Verify ownership
      if (!p.inventory || !p.inventory.includes(itemId)) return;
      p.clothes = p.clothes || {};
      p.clothes[slot] = itemId;
    } 
    // Handle standard catalog items
    else if (['shirt','pants','shoes'].includes(slot)) {
      if (!CATALOG[slot] || !CATALOG[slot].includes(itemId)) return;
      p.clothes = p.clothes || {};
      p.clothes[slot] = itemId;
    } else {
      return;
    }

    // וודא שהמטבעות והניקוד תמיד נשמרים
    if (p.coins === undefined || p.coins === null) p.coins = 0;
    if (p.score === undefined || p.score === null) p.score = 0;
    // שלח עדכון עם כל השדות (כולל coins, score)
    const updateData = {
      id: p.id,
      x: p.x,
      y: p.y,
      name: p.name,
      color: p.color,
      clothes: p.clothes,
      score: p.score,
      coins: p.coins,
      inventory: p.inventory || [],
      isInvisible: p.isInvisible || false,
      isStarred: p.isStarred || false
    };
    // אם השחקן בלתי נראה, שלח עדכון רק לבעלים עצמו, אחרת לכולם
    if (p.isInvisible) {
      socket.emit('player:update', updateData);
    } else {
      io.emit('player:update', updateData);
    }
  });

  socket.on('chat:message', (msg) => {
    const p = players[socket.id];
    if (!p) return;
    const text = String(msg || '').slice(0, 200);
    if (!text.trim()) return;
    io.emit('chat:message', { id: socket.id, name: p.name, text, ts: Date.now() });
  });

  socket.on('leaderboard:request', () => {
    socket.emit('leaderboard:update', getLeaderboard());
  });

  // Simple admin controls (trusted client): toggle invisible / star for any player
  socket.on('admin:setFlags', (payload = {}) => {
    const { targetId, isInvisible, isStarred } = payload;
    if (!targetId || !players[targetId]) return;
    const p = players[targetId];
    if (typeof isInvisible === 'boolean') p.isInvisible = isInvisible;
    if (typeof isStarred === 'boolean') p.isStarred = isStarred;
    // שלח עדכון עם כל השדות (כולל isStarred, isInvisible)
    const updateData = {
      id: p.id,
      x: p.x,
      y: p.y,
      name: p.name,
      color: p.color,
      clothes: p.clothes,
      score: p.score,
      coins: p.coins,
      inventory: p.inventory || [],
      isInvisible: p.isInvisible || false,
      isStarred: p.isStarred || false
    };
    // אם השחקן בלתי נראה, שלח עדכון רק לבעלים עצמו, אחרת לכולם
    if (p.isInvisible) {
      const targetSocket = io.sockets.sockets.get(targetId);
      if (targetSocket) targetSocket.emit('player:update', updateData);
    } else {
      io.emit('player:update', updateData);
    }
  });

  // Admin: הוסף מטבעות לשחקן
  socket.on('admin:addCoins', (payload = {}) => {
    const { targetId, amount } = payload;
    if (!targetId || !players[targetId]) return;
    if (typeof amount !== 'number' || amount <= 0) return;
    const p = players[targetId];
    // וודא שהמטבעות הקיימים נשמרים (אם לא מוגדרים, התחל מ-0)
    if (p.coins === undefined || p.coins === null) p.coins = 0;
    p.coins = p.coins + amount;
    // שלח עדכון עם כל השדות
    const updateData = {
      id: p.id,
      x: p.x,
      y: p.y,
      name: p.name,
      color: p.color,
      clothes: p.clothes,
      score: p.score,
      coins: p.coins,
      inventory: p.inventory || [],
      isInvisible: p.isInvisible || false,
      isStarred: p.isStarred || false
    };
    // אם השחקן בלתי נראה, שלח עדכון רק לבעלים עצמו, אחרת לכולם
    if (p.isInvisible) {
      const targetSocket = io.sockets.sockets.get(targetId);
      if (targetSocket) targetSocket.emit('player:update', updateData);
    } else {
      io.emit('player:update', updateData);
    }
    // שלח הודעה לשחקן שקיבל את המטבעות
    const targetSocket = io.sockets.sockets.get(targetId);
    if (targetSocket) {
      const fromPlayer = players[socket.id];
      targetSocket.emit('admin:coinsGranted', {
        amount,
        fromId: socket.id,
        fromName: (fromPlayer && fromPlayer.name) || 'מנהל'
      });
    }

    // עדכן את הלוח תוצאות
    io.emit('leaderboard:update', getLeaderboard());
  });

  // Admin: תן לשחקן את כל הפריטים מהחנות בחינם
  socket.on('admin:unlockAllItems', () => {
    const p = players[socket.id];
    if (!p) return;

    p.inventory = p.inventory || [];
    const allItemIds = Object.keys(SHOP_ITEMS);

    // הוסף כל פריט מהחנות אם עוד לא קיים בתיק
    allItemIds.forEach(id => {
      if (!p.inventory.includes(id)) {
        p.inventory.push(id);
      }
    });

    // שלח עדכון מלא כולל ה-inventory החדש
    const updateData = {
      id: p.id,
      x: p.x,
      y: p.y,
      name: p.name,
      color: p.color,
      clothes: p.clothes,
      score: p.score,
      coins: p.coins,
      inventory: p.inventory,
      isInvisible: p.isInvisible || false,
      isStarred: p.isStarred || false
    };

    if (p.isInvisible) {
      const targetSocket = io.sockets.sockets.get(socket.id);
      if (targetSocket) targetSocket.emit('player:update', updateData);
    } else {
      io.emit('player:update', updateData);
    }

    io.emit('leaderboard:update', getLeaderboard());
  });

  socket.on('shop:buy', (itemId) => {
    const p = players[socket.id];
    if (!p || !itemId) return;
    
    const item = SHOP_ITEMS[itemId];
    if (!item) return; // Item doesn't exist
    
    p.coins = p.coins || 0;
    if (p.coins < item.cost) return; // Not enough money
    
    p.inventory = p.inventory || [];
    if (p.inventory.includes(itemId)) return; // Already owned
    
    // Transaction
    p.coins -= item.cost;
    p.inventory.push(itemId);
    
    // Send update
    const updateData = {
      id: p.id,
      x: p.x,
      y: p.y,
      name: p.name,
      color: p.color,
      clothes: p.clothes,
      score: p.score,
      coins: p.coins,
      inventory: p.inventory,
      isInvisible: p.isInvisible || false,
      isStarred: p.isStarred || false
    };
    
    if (p.isInvisible) {
      const targetSocket = io.sockets.sockets.get(socket.id);
      if (targetSocket) targetSocket.emit('player:update', updateData);
    } else {
      io.emit('player:update', updateData);
    }
    
    // Update leaderboard
    io.emit('leaderboard:update', getLeaderboard());
  });

  socket.on('disconnect', () => {
    delete players[socket.id];
    socket.broadcast.emit('player:leave', socket.id);
    io.emit('leaderboard:update', getLeaderboard());
  });
});

app.get('/healthz', (_, res) => res.send('ok'));

server.listen(PORT, () => {
  console.log(`Listening on http://localhost:${PORT}`);
});
