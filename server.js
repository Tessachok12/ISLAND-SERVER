const WebSocket = require('ws');
const port = process.env.PORT || 8080;
const wss = new WebSocket.Server({ port });

// { roomName: { pass: "123", host: "НикСоздателя", started: false, clients: Set } }
const rooms = {};

function broadcastRooms() {
  const list = Object.keys(rooms)
    .filter(name => rooms[name].clients.size > 0)
    .map(name => `${name}:${rooms[name].pass ? '1' : '0'}:${rooms[name].started ? '1' : '0'}`)
    .join(',');

  wss.clients.forEach(c => {
    if (c.readyState === WebSocket.OPEN && !c.room) {
      c.send(`ROOMS|${list}`);
    }
  });
}

function sendRoomPlayers(roomName) {
  const room = rooms[roomName];
  if (!room) return;
  const nicks = Array.from(room.clients).map(c => c.nick).join(',');
  room.clients.forEach(c => {
    if (c.readyState === WebSocket.OPEN) {
      c.send(`ROOM_PLAYERS|${room.host}|${nicks}`);
    }
  });
}

function leaveCurrentRoom(ws) {
  const rName = ws.room;
  if (!rName || !rooms[rName]) return;
  const room = rooms[rName];
  room.clients.delete(ws);
  ws.room = '';

  if (room.clients.size === 0) {
    delete rooms[rName];
  } else {
    // Если вышел создатель, передаём права хоста следующему игроку
    if (room.host === ws.nick) {
      const nextHost = room.clients.values().next().value;
      room.host = nextHost.nick;
    }
    room.clients.forEach(peer => {
      if (peer.readyState === WebSocket.OPEN) peer.send(`PEER_LEFT|${ws.nick}`);
    });
    sendRoomPlayers(rName);
  }
  broadcastRooms();
}

wss.on('connection', (ws) => {
  ws.nick = '';
  ws.room = '';

  ws.on('message', (raw) => {
    const parts = raw.toString().split('|');
    const cmd = parts;

    if (cmd === 'NICK') {
      const wanted = (parts || '').trim();
      let taken = false;
      wss.clients.forEach(c => { if (c.nick === wanted) taken = true; });
      if (!wanted || taken) ws.send('NICK_ERR');
      else {
        ws.nick = wanted;
        ws.send('NICK_OK');
        broadcastRooms();
      }
    }

    else if (cmd === 'CREATE') {
      const rName = (parts || '').trim();
      const rPass = parts || '';
      if (!rName || (rooms[rName] && rooms[rName].clients.size > 0)) {
        ws.send('ROOM_ERR|Комната уже существует');
        return;
      }
      rooms[rName] = { pass: rPass, host: ws.nick, started: false, clients: new Set([ws]) };
      ws.room = rName;
      ws.send(`JOIN_OK|${rName}|1|0`); // 1 = я хост, 0 = игра ещё не началась
      sendRoomPlayers(rName);
      broadcastRooms();
    }

    else if (cmd === 'JOIN') {
      const rName = parts;
      const rPass = parts || '';
      const room = rooms[rName];
      if (!room || room.clients.size === 0) {
        ws.send('ROOM_ERR|Комната не найдена');
        return;
      }
      if (room.pass !== rPass) {
        ws.send('ROOM_ERR|Неверный пароль');
        return;
      }
      room.clients.forEach(peer => {
        if (peer.readyState === WebSocket.OPEN) peer.send(`PEER_JOIN|${ws.nick}`);
      });
      room.clients.add(ws);
      ws.room = rName;
      // Отправляем вошедшему: название, isHost (0), started (1 если игра уже идёт!)
      ws.send(`JOIN_OK|${rName}|0|${room.started ? '1' : '0'}`);
      sendRoomPlayers(rName);
    }

    else if (cmd === 'START' && ws.room && rooms[ws.room]) {
      const room = rooms[ws.room];
      if (room.host === ws.nick) {
        room.started = true;
        room.clients.forEach(peer => {
          if (peer.readyState === WebSocket.OPEN) peer.send('GAME_START');
        });
        broadcastRooms();
      }
    }

    else if (cmd === 'LEAVE') {
      leaveCurrentRoom(ws);
      ws.send('LEFT_OK');
    }

    else if ((cmd === 'CHAT' || cmd === 'POS') && ws.room && rooms[ws.room]) {
      rooms[ws.room].clients.forEach(peer => {
        if (peer !== ws && peer.readyState === WebSocket.OPEN) {
          peer.send(`${cmd}|${ws.nick}|${parts.slice(1).join('|')}`);
        }
      });
    }
  });

  ws.on('close', () => leaveCurrentRoom(ws));
});

console.log('Server running on port ' + port);
    
