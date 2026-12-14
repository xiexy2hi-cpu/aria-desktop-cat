const relayUrl = (process.env.ARIA_RELAY_URL || 'https://aria-cuddle-relay.xiexy2hi.workers.dev').replace(/\/+$/, '');
const adminSecret = process.env.ARIA_ADMIN_CODE_SECRET || '';

if (adminSecret.length < 32) {
  console.error('缺少有效的 ARIA_ADMIN_CODE_SECRET。请通过 scripts/create-license-code.ps1 运行。');
  process.exit(1);
}

let response;
try {
  response = await fetch(`${relayUrl}/v1/admin/license-code`, {
    method: 'POST',
    headers: { authorization: `Bearer ${adminSecret}` },
    signal: AbortSignal.timeout(15_000),
  });
} catch (error) {
  console.error(`连接配对服务失败：${error.message}`);
  process.exit(1);
}

const data = await response.json().catch(() => ({}));
if (!response.ok || typeof data.code !== 'string' || data.oneTime !== true) {
  console.error(data.error || `配对服务返回 HTTP ${response.status}`);
  process.exit(1);
}

console.log('一次性永久解锁码（只显示这一次，请单独发给已付款用户）：');
console.log(data.code);
