require('dotenv').config();
const express = require('express');
const http = require('http');
const cors = require('cors');
const mongoose = require('mongoose');
const multer = require('multer');
const path = require('path');

const app = express();
app.use(cors());
app.use(express.json());

// Serve static frontend files
app.use(express.static(path.join(__dirname, "public")));

// CLOUDINARY SETUP
const cloudinaryUrl = process.env.CLOUDINARY_URL || '';
let cloudinary = null;
if (cloudinaryUrl) {
  cloudinary = require('cloudinary').v2;
  cloudinary.config({ cloudinary_url: cloudinaryUrl });
}

// HTTP + SOCKET SERVER
const server = http.createServer(app);
const { Server } = require('socket.io');
const io = new Server(server, {
  cors: { origin: process.env.FRONTEND_ORIGIN || "*", methods: ["GET", "POST"] }
});

// MONGO SETUP
const MONGO_URI = process.env.MONGO_URI || '';
let Message;

if (MONGO_URI) {
  mongoose.connect(MONGO_URI, { useNewUrlParser: true, useUnifiedTopology: true })
    .then(() => console.log("MongoDB connected"))
    .catch(err => console.log("MongoDB error:", err));

  const msgSchema = new mongoose.Schema({
    username: String,
    socketId: String,
    room: String,
    text: String,
    privateTo: String,
    createdAt: { type: Date, default: Date.now },
    type: { type: String, default: "text" },  // text | image | file
    fileUrl: String,
    seenBy: [String]
  });

  Message = mongoose.model("Message", msgSchema);
} else {
  console.log("No MONGO_URI found → Using in-memory message storage.");
}

const memoryMessages = [];
const users = {}; // socketId -> { username, room }

function usersInRoom(room) {
  return Object.entries(users)
    .filter(([id, u]) => u.room === room)
    .map(([id, u]) => ({ id, username: u.username }));
}

// FILE UPLOAD SETUP
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }
});

// UPLOAD API
app.post("/api/upload", upload.single("file"), async (req, res) => {
  if (!cloudinary) return res.status(500).json({ error: "Cloudinary not configured" });
  if (!req.file) return res.status(400).json({ error: "No file uploaded" });

  try {
    const stream = cloudinary.uploader.upload_stream(
      { folder: "livesync_uploads" },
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

// FETCH MESSAGES
app.get("/api/messages/:room?", async (req, res) => {
  const room = req.params.room || "global";
  if (Message) {
    const msgs = await Message.find({ room })
      .sort({ createdAt: 1 })
      .limit(500)
      .lean();
    return res.json({ messages: msgs });
  }
  const msgs = memoryMessages.filter(m => m.room === room).slice(-500);
  res.json({ messages: msgs });
});

// SOCKET EVENTS
io.on("connection", (socket) => {
  console.log("User connected:", socket.id);

  // Join room
  socket.on("join-room", async ({ username, room }) => {
    socket.join(room);
    socket.data.username = username;
    socket.data.room = room;
    users[socket.id] = { username, room };

    io.to(room).emit("room-users", usersInRoom(room));

    // SEND recent messages
    if (Message) {
      const msgs = await Message.find({ room, privateTo: { $exists: false } })
        .sort({ createdAt: 1 })
        .limit(200)
        .lean();
      socket.emit("room-messages", msgs);
    } else {
      const msgs = memoryMessages.filter(m => m.room === room && !m.privateTo).slice(-200);
      socket.emit("room-messages", msgs);
    }
  });

  // Typing indicator
  socket.on("typing", ({ room, username, typing }) => {
    socket.to(room).emit("typing", { username, typing });
  });

  // SEND MESSAGE
  socket.on("send-message", async ({ room, username, text, privateToId, type, fileUrl }) => {
    const msg = {
      username,
      room,
      text,
      createdAt: new Date(),
      type: type || "text",
      fileUrl: fileUrl || null
    };

    // PRIVATE MESSAGE
    if (privateToId) {
      msg.privateTo = privateToId;
      msg.socketId = socket.id;

      if (Message) {
        const m = new Message(msg);
        await m.save();
        io.to(socket.id).emit("new-message", m.toObject());
        io.to(privateToId).emit("new-message", m.toObject());
      } else {
        msg._id = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        memoryMessages.push(msg);
        io.to(socket.id).emit("new-message", msg);
        io.to(privateToId).emit("new-message", msg);
      }
      return;
    }

    // PUBLIC MESSAGE
    if (Message) {
      const m = new Message({ ...msg, socketId: socket.id });
      await m.save();
      io.to(room).emit("new-message", m.toObject());
    } else {
      msg._id = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      msg.socketId = socket.id;
      memoryMessages.push(msg);
      io.to(room).emit("new-message", msg);
    }
  });

  // MESSAGE SEEN
  socket.on("message-seen", async ({ messageId, room }) => {
    if (Message) {
      const m = await Message.findById(messageId);
      if (m) {
        if (!m.seenBy) m.seenBy = [];
        if (!m.seenBy.includes(socket.id)) {
          m.seenBy.push(socket.id);
          await m.save();
        }
        io.to(room).emit("message-seen", { messageId, seenBy: m.seenBy });
      }
    } else {
      const m = memoryMessages.find(x => String(x._id) === String(messageId));
      if (m) {
        if (!m.seenBy) m.seenBy = [];
        if (!m.seenBy.includes(socket.id)) m.seenBy.push(socket.id);
        io.to(room).emit("message-seen", { messageId, seenBy: m.seenBy });
      }
    }
  });

  // DISCONNECT
  socket.on("disconnect", () => {
    const username = socket.data.username;
    const room = socket.data.room;

    delete users[socket.id];

    if (room) {
      io.to(room).emit("room-users", usersInRoom(room));
    }

    console.log("Disconnected:", socket.id);
  });
});

// SPA FALLBACK (IMPORTANT FOR RENDER)
app.get("*", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

// START SERVER
const PORT = process.env.PORT || 5000;
server.listen(PORT, () => console.log("Server running on port", PORT));
