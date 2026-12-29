// 依班號與出發日期查航班；金鑰只存在 Vercel 環境變數
const hits = new Map();

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: '只接受 GET' });
  const key = process.env.AERODATABOX_API_KEY;
  if (!key) return res.status(500).json({ error: '伺服器尚未設定航班金鑰' });

  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0];
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter(t => now - t < 60000);
  if (recent.length >= 5) return res.status(429).json({ error: '查詢太頻繁，請稍後再試' });
  hits.set(ip, [...recent, now]);

  const no = String(req.query.no || '').replace(/\s/g, '').toUpperCase();
  const date = String(req.query.date || '');
  if (!/^[A-Z0-9]{3,8}$/.test(no) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return res.status(400).json({ error: '班號或日期格式錯誤' });
  }

  try {
    const r = await fetch(`https://api.aerodatabox.com/flights/number/${no}/${date}?dateLocalRole=Departure`, {
      headers: { 'X-Api-Key': key },
      signal: AbortSignal.timeout(9000)
    });
    if (r.status === 204 || r.status === 404) return res.status(404).json({ error: '查不到這天的班機' });
    if (!r.ok) {
      console.error('AeroDataBox', r.status, await r.text());
      return res.status(502).json({ error: `航班服務錯誤（${r.status}）` });
    }
    const data = await r.json();
    const f = Array.isArray(data) ? data[0] : null;
    if (!f) return res.status(404).json({ error: '查不到這天的班機' });

    const place = p => [p?.airport?.iata, p?.terminal ? `T${String(p.terminal).replace(/^T/i, '')}` : ''].filter(Boolean).join(' ');
    const time = p => String(p?.scheduledTime?.local || '').slice(11, 16); // 當地時間 HH:mm
    return res.status(200).json({
      from: place(f.departure), to: place(f.arrival),
      dep: time(f.departure), arr: time(f.arrival),
      note: f.airline?.name || ''
    });
  } catch (err) {
    console.error(err);
    return res.status(502).json({ error: '航班查詢失敗' });
  }
}
