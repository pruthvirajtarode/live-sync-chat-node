/* client.js — Premium Glass UI (Option A) */
/* Works with server.js (Option B backend features) */

const socket = io();

// UI refs
const roomInput = document.getElementById('roomInput');
const joinRoomBtn = document.getElementById('joinRoomBtn');
const usersList = document.getElementById('usersList');
const roomNameEl = document.getElementById('roomName');
const roomSubEl = document.getElementById('roomSub');
const messagesEl = document.getElementById('messages');
const typingIndicator = document.getElementById('typingIndicator');
const usernameInput = document.getElementById('username');
const messageInput = document.getElementById('messageInput');
const sendBtn = document.getElementById('sendBtn');

const emojiBtn = document.getElementById('emojiBtn');
const emojiPicker = document.getElementById('emojiPicker');
const attachBtn = document.getElementById('attachBtn');

const profileAvatar = document.getElementById('profileAvatar');
const profileName = document.getElementById('profileName');
const profileStatus = document.getElementById('profileStatus');

const openProfile = document.getElementById('openProfile');
const rightPanel = document.getElementById('rightPanel');
const closeProfile = document.getElementById('closeProfile');
const saveProfile = document.getElementById('saveProfile');
const profileNameInput = document.getElementById('profileNameInput');
const profileColor = document.getElementById('profileColor');

let currentRoom = null;
let localName = localStorage.getItem('livesync_name') || '';
let localColor = localStorage.getItem('livesync_color') || '#6e42f5';
let typingTimer = null;

// initial UI restore
if (localName) usernameInput.value = localName;
profileAvatar.textContent = (localName || 'G').charAt(0).toUpperCase();
profileAvatar.style.background = localColor;
profileName.textContent = localName || 'Guest';

// helpers
const esc = s => String(s||'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const fmt = t => { try { return new Date(t).toLocaleString(); } catch(e){ return ''; } };

// join room
joinRoomBtn.onclick = () => {
  const room = (roomInput.value || 'global').trim();
  if(!room) return alert('Please enter a room name.');
  localName = (usernameInput.value || localName || `Guest${Math.floor(Math.random()*900)+100}`).trim();
  localStorage.setItem('livesync_name', localName);
  localStorage.setItem('livesync_color', localColor);

  currentRoom = room;
  roomNameEl.textContent = room;
  roomSubEl.textContent = `In ${room}`;
  profileStatus.textContent = `In ${room}`;
  profileName.textContent = localName;
  profileAvatar.textContent = localName.charAt(0).toUpperCase();
  profileAvatar.style.background = localColor;

  socket.emit('join-room', { username: localName, room });
  messagesEl.innerHTML = '';
};

// send message (text)
sendBtn.onclick = sendMessage;
messageInput.addEventListener('keyup', e => { if(e.key === 'Enter') sendMessage(); });

function sendMessage(){
  if(!currentRoom) return alert('Join a room first');
  const text = messageInput.value.trim();
  if(!text) return;
  socket.emit('send-message', { room: currentRoom, username: localName, text });
  messageInput.value = '';
}

// typing
messageInput.addEventListener('input', () => {
  socket.emit('typing', { room: currentRoom, username: localName, typing: true });
  clearTimeout(typingTimer);
  typingTimer = setTimeout(()=> socket.emit('typing', { room: currentRoom, username: localName, typing: false }), 900);
});

// emoji
emojiBtn.onclick = () => emojiPicker.classList.toggle('hidden');
emojiPicker && emojiPicker.addEventListener('click', (e) => {
  if(e.target.classList.contains('emoji')) { messageInput.value += e.target.textContent; messageInput.focus(); }
});

// attach -> upload
attachBtn.onclick = async () => {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '*/*';
  input.onchange = async () => {
    const file = input.files[0];
    if(!file) return;
    const fd = new FormData();
    fd.append('file', file);
    const res = await fetch('/api/upload', { method: 'POST', body: fd });
    const data = await res.json();
    if (!res.ok) return alert('Upload failed: ' + (data && data.error ? data.error : 'unknown'));
    socket.emit('send-message', { room: currentRoom, username: localName, text: file.name, type: 'image', fileUrl: data.url });
  };
  input.click();
};

// profile panel
openProfile.onclick = () => { rightPanel.classList.remove('hidden'); rightPanel.setAttribute('aria-hidden','false'); profileNameInput.value = profileName.textContent; profileColor.value = localColor; };
closeProfile.onclick = () => { rightPanel.classList.add('hidden'); rightPanel.setAttribute('aria-hidden','true'); };
saveProfile && saveProfile.addEventListener('click', () => {
  const n = profileNameInput.value.trim();
  const c = profileColor.value;
  if (n) { localName = n; localStorage.setItem('livesync_name', localName); usernameInput.value = localName; profileName.textContent = localName; profileAvatar.textContent = localName.charAt(0).toUpperCase(); }
  if (c) { localColor = c; localStorage.setItem('livesync_color', localColor); profileAvatar.style.background = localColor; }
  rightPanel.classList.add('hidden');
});

// socket events
socket.on('room-messages', msgs => {
  messagesEl.innerHTML = '';
  msgs.forEach(m => appendMessage(m, m.username === localName));
  scrollBottom();
});

socket.on('new-message', m => {
  appendMessage(m, m.username === localName);
  scrollBottom();
});

socket.on('typing', ({ username, typing }) => {
  typingIndicator.textContent = typing ? `${username} is typing…` : '';
});

socket.on('room-users', users => {
  usersList.innerHTML = '';
  users.forEach(u => {
    const li = document.createElement('li');
    li.innerHTML = `
      <div style="display:flex;align-items:center;gap:12px;width:100%">
        <div style="width:44px;height:44px;border-radius:10px;background:${localColor};color:#fff;display:grid;place-items:center;font-weight:700">
          ${esc(u.username.charAt(0).toUpperCase())}
        </div>
        <div style="flex:1">
          <div style="font-weight:700">${esc(u.username)}</div>
          <div class="muted" style="font-size:12px">In ${currentRoom || ''}</div>
        </div>
        <button class="dm-btn btn ghost" data-id="${u.id}" style="margin-left:auto">DM</button>
      </div>
    `;
    usersList.appendChild(li);
  });

  // DM handlers
  document.querySelectorAll('.dm-btn').forEach(b => {
    b.onclick = () => {
      const id = b.dataset.id;
      const name = b.parentElement.querySelector('div > div').innerText;
      const txt = prompt(`Send private message to ${name}:`);
      if (txt) socket.emit('send-message', { room: currentRoom, username: localName, text: txt, privateToId: id });
    };
  });
});

socket.on('message-seen', ({ messageId, seenBy }) => {
  const el = document.querySelector(`[data-msgid="${messageId}"]`);
  if (el) {
    const seenEl = el.querySelector('.seen-badge');
    if (seenEl) {
      seenEl.textContent = (seenBy && seenBy.length > 0) ? '✓✓' : '✓';
      seenEl.style.opacity = 0.9;
    }
  }
});

// intersection observer to mark seen
const obs = new IntersectionObserver(entries => {
  entries.forEach(en => {
    if (en.isIntersecting) {
      const el = en.target;
      const id = el.getAttribute('data-msgid');
      if (id) socket.emit('message-seen', { messageId: id, room: currentRoom });
    }
  });
}, { root: messagesEl, threshold: 0.7 });

// create message DOM
function appendMessage(m, mine = false) {
  const id = m._id || m.id || (`${Date.now()}_${Math.random().toString(36).slice(2,8)}`);
  const row = document.createElement('div');
  row.className = 'msg-row' + (mine ? ' me' : '');
  const avatar = document.createElement('div');
  avatar.className = 'avatar-circle';
  avatar.style.background = localColor;
  avatar.textContent = (m.username || 'G').charAt(0).toUpperCase();

  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.setAttribute('data-msgid', id);

  bubble.innerHTML = `<div style="font-weight:700">${esc(m.username || 'Guest')}</div>`;

  if (m.type === 'image' && m.fileUrl) {
    bubble.innerHTML += `<div style="margin-top:8px"><img src="${esc(m.fileUrl)}" style="max-width:380px;border-radius:10px"/></div>`;
  } else {
    bubble.innerHTML += `<div style="margin-top:8px">${esc(m.text)}</div>`;
  }

  bubble.innerHTML += `<div class="meta">${fmt(m.createdAt)} <span class="seen-badge" style="margin-left:8px;opacity:0.35">${(m.seenBy && m.seenBy.length>0)?'✓✓':''}</span></div>`;

  row.appendChild(avatar);
  row.appendChild(bubble);
  messagesEl.appendChild(row);

  obs.observe(bubble);
}

function scrollBottom() { messagesEl.scrollTop = messagesEl.scrollHeight; }
