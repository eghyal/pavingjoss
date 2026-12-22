# Paving Joss ERP

Aplikasi ERP dan Shopfront web. Server Node.js menjalankan API, Socket.IO, dan aset Vite di satu origin. Kedua aplikasi Flutter berada di direktori proyek masing-masing.

```bash
npm ci
npm run dev
```

Untuk menjalankan build produksi pada disk lokal:

```bash
npm run build
NODE_ENV=production npm start
```

Konfigurasi OAuth, gateway OTP, relay komunikasi, replikasi cloud, dan penyimpanan mengikuti [panduan live hosting](../Live_Hosting_Steps.md). Isi environment lokal sesuai [.env.example](.env.example).
