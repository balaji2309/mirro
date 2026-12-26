// Usage: node scripts/seed.js <baseUrl> <boardId> <token> (adds 2,000 objects)
const [base, board, token] = process.argv.slice(2);
let next = 0;
async function worker() {
  while (next < 2000) {
    const i = next++;
    const res = await fetch(`${base}/api/boards/${board}/objects`, { method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'sticky', x: (i % 50) * 180, y: Math.floor(i / 50) * 140, w: 160, h: 120, text: 'Note ' + i }) });
    if (!res.ok) throw new Error('seed failed ' + res.status);
  }
}
await Promise.all(Array.from({ length: 20 }, worker));
console.log('Seeded 2000 objects');
