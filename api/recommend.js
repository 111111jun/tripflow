// Vercel Serverless Function：API Key 只存在伺服器的環境變數
const MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const hits = new Map(); // 簡易限流（每個伺服器實例各自計算）

const clean = (v, max) => String(v ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, max);

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: '只接受 POST' });
  if (!process.env.GEMINI_API_KEY) return res.status(500).json({ error: '伺服器尚未設定金鑰' });

  const ip = clean(req.headers['x-forwarded-for'], 100).split(',')[0];
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter(t => now - t < 60000);
  if (recent.length >= 5) return res.status(429).json({ error: '請求太頻繁，請一分鐘後再試' });
  hits.set(ip, [...recent, now]);

  const destination = clean(req.body?.destination, 40);
  const style = clean(req.body?.style, 40);
  const exclude = (Array.isArray(req.body?.exclude) ? req.body.exclude : [])
    .slice(0, 100).map(x => clean(x, 40)).filter(Boolean);
  if (!destination) return res.status(400).json({ error: '缺少目的地' });

  // 提示詞由後端組合，外部無法把這支 API 當成任意聊天使用
  const prompt = `你是旅遊規劃師。請為「${destination}」（風格：${style}）推薦 3 個真實存在的景點、美食或購物點。不要重複：${exclude.join('、') || '無'}。只回傳 JSON 陣列：[{"name":"名稱","time":"15:00","duration":"1.5 小時","cost":300,"category":"attraction|food|shopping","note":"簡短理由"}]`;

  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json' }
      }),
      signal: AbortSignal.timeout(25000)
    });
    if (!r.ok) {
      console.error('Gemini', r.status, await r.text());
      return res.status(502).json({ error: 'AI 服務暫時無法使用' });
    }
    const data = await r.json();
    const list = JSON.parse(data?.candidates?.[0]?.content?.parts?.[0]?.text || '[]');
    const items = (Array.isArray(list) ? list : []).slice(0, 3).map(x => ({
      name: clean(x?.name, 40),
      time: /^([01]\d|2[0-3]):[0-5]\d$/.test(x?.time) ? x.time : '12:00',
      duration: clean(x?.duration, 12) || '1 小時',
      cost: Math.max(0, Number(x?.cost) || 0),
      category: ['attraction', 'food', 'shopping'].includes(x?.category) ? x.category : 'attraction',
      note: clean(x?.note, 120)
    })).filter(x => x.name);
    return res.status(200).json({ items });
  } catch (err) {
    console.error(err);
    return res.status(502).json({ error: 'AI 回應失敗，請再試一次' });
  }
}
