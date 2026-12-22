# NestMotion Studio

AI video studio sample — script থেকে scene, voice upload, preview, আর browser-এই
video render (WebM download)।

- **Code:** GitHub repo-তে থাকবে
- **Hosting:** শুধু Firebase Hosting (অন্য কোনো site নয়)

## Files

| File | কাজ |
|---|---|
| `index.html` | পুরো app (single self-contained file) |
| `firebase.json` | Firebase Hosting config |
| `README.md` | এই guide |

## GitHub-এ তোলা

```bash
git init
git add index.html firebase.json README.md
git commit -m "NestMotion Studio sample"
git branch -M main
git remote add origin https://github.com/<username>/nestmotion-studio.git
git push -u origin main
```

## Firebase Hosting-এ deploy

একবারই setup:

```bash
npm install -g firebase-tools
firebase login
firebase init hosting   # existing project বাছুন, public directory = . (dot)
```

প্রতিবার deploy:

```bash
firebase deploy --only hosting
```

Deploy হলে site পাবেন: `https://<project-id>.web.app`

> Note: `firebase init` চালালে `.firebaserc` file তৈরি হবে — সেটাও GitHub-এ
> commit করে রাখুন, তাহলে পরে যেকোনো computer থেকে deploy করা যাবে।

## এখন যা কাজ করে (sample)

- Script লিখলে বাক্য অনুযায়ী scene ভাগ হয়
- Voice MP3/WAV upload — scene-এর সময় voice-এর দৈর্ঘ্য অনুযায়ী ভাগ হয়
- Style: Cinematic / Mystery / News / Kids (canvas-generated scene art)
- Size: 16:9, 9:16, 1:1
- Preview: Ken Burns zoom + subtitle, voice-এর সাথে sync
- Create Video: canvas + voice মিলিয়ে WebM render, progress bar, download

## পরের ধাপ (এখনো যুক্ত হয়নি)

- **Cloudflare Workers AI** দিয়ে আসল AI scene ছবি। Token কখনোই এই page-এ
  রাখা যাবে না — token থাকবে Cloudflare Worker-এ (server-side), site শুধু
  Worker-কে call করবে।
- "10,000 credits" pill এখন শুধু display; আসল balance আসবে ওই hookup-এর পর।
- MP4 export (এখন WebM; Chrome-এ সবচেয়ে ভালো চলে)।
