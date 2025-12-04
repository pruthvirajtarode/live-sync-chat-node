
Live Sync — Node.js + Socket.io Real-Time Chat (Converted)

This project is a ready-to-deploy Node.js + Socket.io real-time chat application.
It was generated as an upgraded replacement for the original PHP Live Sync Chat app.
It supports optional MongoDB persistence (via MONGO_URI). If no MONGO_URI is provided, messages are kept in memory (reset on restart).

How to run locally:
1. cd backend
2. cp .env.example .env  (then edit .env to add MONGO_URI if you want)
3. npm install
4. npm run dev   (requires nodemon) or npm start

Deploy to Render:
- Create a new Web Service (Connect GitHub repo or Drag & Drop)
- Root: backend
- Build Command: npm install
- Start Command: npm start
- Add Environment Variables:
  - PORT = 5000
  - MONGO_URI = <your atlas connection string> (optional)
  - FRONTEND_ORIGIN = https://your-frontend-origin (optional)

Notes:
- Socket.io uses the same origin as the server; when deploying frontend separately, set FRONTEND_ORIGIN to your frontend URL or allow all origins.
- If you want to separate frontend, copy the contents of backend/public into a static hosting provider (Netlify/Vercel) and set FRONTEND_ORIGIN accordingly.
