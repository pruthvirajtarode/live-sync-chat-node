require('dotenv').config();
const express = require('express');
const http = require('http');
const cors = require('cors');
const mongoose = require('mongoose');
const multer = require('multer');

const cloudinaryUrl = process.env.CLOUDINARY_URL || '';
let cloudinary = null;
if (cloudinaryUrl) {
  // lazily require cloudinary to avoid crash if not installed
  cloudinary = require('cloudinary').v2;
  cloudinary.config({ cloudinary_url: cloudinaryUrl });
}

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(__dirname + '/public'));

const server = http.createServer(app);
const { Server } = require('socket.io');
const io = new Server(server, { cors: { origin: process.env.FRONTEND_ORIGIN || '*', methods: ["GET","POST"] } });

const MONGO_URI = process.env.MONGO_URI || '';
let Message;

if (MONGO_URI) {
  mongoose.connect(MONGO_URI, { useNewUrlParser:true, useUnifiedTopology:true })
    .then(()=> console.log('MongoDB connected'))
    .catch(err=> console.log('MongoDB connection error', err));

  const msgSchema = new mongoose.Schema({
    username: String,
    socketId: String,
    room: String,
    text: String,
    privateTo: String,
    createdAt: { type: Date, default: Date.now },
    type: { type: String, default: 'text' }, // 'text' | 'image' | 'file'
    fileUrl: String,
    seenBy: [String] // socketIds who have seen
  });

  Message = mongoose.model('Message', msgSchema);
} else {
  console.log('No MONGO_URI provided — messages will be stored in memory only.');
}

// in-memory fallback
const memoryMessages = [];
const users = {}; // socketId -> {username, room}

function usersInRoom(room){
  return Object.entries(users).filter(([id,u])=>u.room===room).map(([id,u])=>({ id, username:u.username }));
}

// upload endpoint (multipart) using multer + cloudinary
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

app.post('/api/upload', upload.single('file'), async (req, res) => {
  if (!cloudinary) return res.status(500).json({ error: 'Cloudinary not configured' });
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

  try {
    const stream = cloudinary.uploader.upload_stream(
      { folder: 'livesync_uploads' },
      (error, result) => {
        if (error) return res.status(500).json({ error: error.message });
        return res.json({ url: result.secure_url, raw: result });
      }
    );
    stream.end(req.file.buffer);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/messages/:room?', async (req, res) => {
  const room = req.params.room || 'global';
  if (Message) {
    const msgs = await Message.find({ room }).sort({ createdAt: 1 }).limit(500).lean();
    return res.json({ messages: msgs });
  }
  const msgs = memoryMessages.filter(m=>m.room===room).slice(-500);
  res.json({ messages: msgs });
});

// socket logic
io.on('connection', socket => {
  console.log('connect', socket.id);

  socket.on('join-room', async ({ username, room }) => {
    socket.join(room);
    socket.data.username = username;
    socket.data.room = room;
    users[socket.id] = { username, room };

    socket.to(room).emit('user-joined', { username, id: socket.id });
    io.to(room).emit('room-users', usersInRoom(room));

    // send last messages
    if (Message) {
      const msgs = await Message.find({ room, privateTo: { $exists: false } }).sort({ createdAt: 1 }).limit(200).lean();
      socket.emit('room-messages', msgs);
    } else {
      const msgs = memoryMessages.filter(m=>m.room===room && !m.privateTo).slice(-200);
      socket.emit('room-messages', msgs);
    }
  });

  socket.on('typing', ({ room, username, typing }) => {
    socket.to(room).emit('typing', { username, typing });
  });

  socket.on('send-message', async ({ room, username, text, privateToId, type, fileUrl }) => {
    // create message object
    const msg = {
      username,
      room,
      text,
      createdAt: new Date(),
      type: type || 'text',
      fileUrl: fileUrl || null
    };

    if (privateToId) {
      // private message: store privateTo as receiver socket id
      msg.privateTo = privateToId;
      msg.socketId = socket.id;

      if (Message) {
        const m = new Message(msg);
        await m.save();
        io.to(socket.id).emit('new-message', m.toObject());
        io.to(privateToId).emit('new-message', m.toObject());
      } else {
        msg._id = `${Date.now()}_${Math.random().toString(36).slice(2,9)}`;
        memoryMessages.push(msg);
        io.to(socket.id).emit('new-message', msg);
        io.to(privateToId).emit('new-message', msg);
      }
      return;
    }

    // public message
    if (Message) {
      const m = new Message({ ...msg, socketId: socket.id });
      await m.save();
      io.to(room).emit('new-message', m.toObject());
    } else {
      msg._id = `${Date.now()}_${Math.random().toString(36).slice(2,9)}`;
      msg.socketId = socket.id;
      memoryMessages.push(msg);
      io.to(room).emit('new-message', msg);
    }
  });

  // read receipt: client sends messageId when they have viewed it
  socket.on('message-seen', async ({ messageId, room }) => {
    // update DB or memory
    if (Message) {
      const m = await Message.findById(messageId);
      if (m) {
        if (!m.seenBy) m.seenBy = [];
        if (!m.seenBy.includes(socket.id)) {
          m.seenBy.push(socket.id);
          await m.save();
        }
        io.to(room).emit('message-seen', { messageId, seenBy: m.seenBy });
      }
    } else {
      const m = memoryMessages.find(x => String(x._id) === String(messageId));
      if (m) {
        if (!m.seenBy) m.seenBy = [];
        if (!m.seenBy.includes(socket.id)) m.seenBy.push(socket.id);
        io.to(room).emit('message-seen', { messageId, seenBy: m.seenBy });
      }
    }
  });

  socket.on('disconnect', () => {
    const username = socket.data.username;
    const room = socket.data.room;
    delete users[socket.id];
    if (room) {
      socket.to(room).emit('user-left', { username, id: socket.id });
      io.to(room).emit('room-users', usersInRoom(room));
    }
    console.log('disconnect', socket.id);
  });
});

const PORT = process.env.PORT || 5000;
server.listen(PORT, ()=> console.log('Server running on', PORT));
