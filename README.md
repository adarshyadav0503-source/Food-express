# 🍕 FoodieExpress - Full-Stack Food Delivery Website & App

A complete, responsive food delivery web application built with **HTML, CSS, JavaScript**, **PWA support (`manifest.json`)**, and a **Node.js + Express Backend** (`backend/`).

## ✨ Features
- 🍽️ **111 Unique Dishes** across 10 categories with verified food images & search/filter
- 🛒 **Order System & Cart** with GST calculation, delivery logic & backend persistence
- 💳 **UPI QR Payment & Cash on Delivery**
- 📅 **Table Booking** with dynamic booked-slot tracking
- 🍳 **20 Detailed Recipes** with ingredients, steps, nutrition & chef tips
- 🤖 **AI Food Suggestions** based on time of day
- 🔐 **Login & Sign Up with OTP (Gmail + Mobile SMS)** via Backend (Nodemailer + Fast2SMS/Twilio), Firebase Phone Auth, or Demo Mode fallback
- 📱 **Responsive & App-Ready (PWA)** — installable on Android/iOS/Desktop

## 📁 Project Structure
```
Food-website/
├── index.html, menu.html, order.html, recipes.html
├── booking.html, about.html, contact.html, login.html
├── manifest.json
├── css/style.css
├── js/script.js
├── images/qr-code.jpg
└── backend/
    ├── server.js
    ├── package.json
    ├── .env.example
    └── data/
```

## 🚀 Run Locally (Frontend + Backend Together)
```bash
cd backend
npm install
copy .env.example .env
# Edit backend/.env to add GMAIL_USER, GMAIL_APP_PASSWORD, and FAST2SMS_API_KEY (or TWILIO_*)
npm start
```
Then open: `http://localhost:5000`

## 🌐 Deploy
- **Frontend (GitHub Pages)**: Push to `main` and enable Pages → `https://adarshyadav0503-source.github.io/Food-express/`
- **Backend (Render / Railway)**: Deploy `backend/` with `npm install` and `npm start` + env vars from `.env.example`, then paste the deployed backend URL in `login.html` → `⚙️ Setup Real Mobile SMS & Gmail`.

## Author
**Adarsh Yadav**
