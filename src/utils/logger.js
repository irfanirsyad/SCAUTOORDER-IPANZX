import chalk from 'chalk';
import { isOwner } from '../core/auth.js';
import { userState } from '../core/state.js';
import { toRupiah } from './format.js';

const SENSITIVE_STEPS = new Set([
  'SET_KIPAY_KEY',
  'WAITING_DO_APIKEY',
  'PANEL_API_PLTA',
  'PANEL_API_PLTC',
]);

const BUY_ACTION_RE =
  /^(buy_|buyvps_|pay_|trx_|orderpanel_pick_|orderpanel_auto_|orderpanel_method_|orderpanel_paid_|custom_buy_|custom_pay_|uprole_pay_|noktel_pay_|nokosm_pay_|app_buy_|game_buy_|wallet_topup_|manual_paid|approve_payment_|reject_payment_)/i;

function wibTime(date = new Date()) {
  const d = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function truncate(text, max = 72) {
  const clean = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1)}…`;
}

/**
 * Format identitas user ringkas untuk baris log terminal.
 * @param {any} from
 * @returns {string}
 */
export function formatActor(from) {
  if (!from) return chalk.gray('unknown');
  const id = from.id ?? '-';
  const name = truncate([from.first_name, from.last_name].filter(Boolean).join(' ') || 'User', 20);
  const uname = from.username ? `@${from.username}` : '';
  const ownerTag = isOwner(id) ? chalk.bgYellow.black.bold(' OWNER ') + ' ' : '';
  const idPart = uname ? `${uname} | ${id}` : `${id}`;
  return `${ownerTag}${chalk.white.bold(name)} ${chalk.gray(`(${idPart})`)}`;
}

/**
 * Klasifikasikan update Telegram menjadi jenis log (`CMD`, `BUY`, `BTN`, `MEDIA`, `MSG`).
 * @param {any} ctx
 */
export function classifyUpdate(ctx) {
  const userId = ctx?.from?.id;
  const activeState = userId ? userState[userId] : null;
  const activeStep = activeState?.step || null;

  if (ctx?.callbackQuery?.data) {
    const data = String(ctx.callbackQuery.data);
    if (BUY_ACTION_RE.test(data)) {
      return { tag: 'BUY', detail: data };
    }
    return { tag: 'BTN', detail: data };
  }

  const msg = ctx?.message;
  if (msg) {
    const rawText = typeof msg.text === 'string' ? msg.text : typeof msg.caption === 'string' ? msg.caption : '';
    const trimmed = rawText.trim();

    if (trimmed.startsWith('/')) {
      const cmd = trimmed.split(/\s+/)[0];
      const args = trimmed.slice(cmd.length).trim();
      const masked = args ? ` ${truncate(args, 40)}` : '';
      return { tag: 'CMD', detail: `${cmd}${masked}` };
    }

    if (msg.photo) return { tag: 'MEDIA', detail: `photo${trimmed ? ` "${truncate(trimmed, 36)}"` : ''}` };
    if (msg.document) return { tag: 'MEDIA', detail: `file:${truncate(msg.document.file_name || 'document', 36)}` };
    if (msg.audio || msg.voice) return { tag: 'MEDIA', detail: msg.audio ? 'audio' : 'voice' };

    if (trimmed) {
      const isSensitive =
        (activeStep && SENSITIVE_STEPS.has(activeStep)) ||
        (activeStep === 'WAITING_CONFIG_VALUE' && Boolean(activeState?.isSecret));
      if (isSensitive) {
        return { tag: 'MSG', detail: `[step:${activeStep}] ***REDACTED***` };
      }
      const stepPrefix = activeStep ? `[step:${activeStep}] ` : '';
      return { tag: 'MSG', detail: `${stepPrefix}"${truncate(trimmed, 56)}"` };
    }
  }

  return { tag: 'SYS', detail: ctx?.updateType || 'update' };
}

function renderBadge(tag) {
  switch (tag) {
    case 'CMD':
      return chalk.bgCyan.black.bold(' CMD ');
    case 'BUY':
      return chalk.bgMagenta.white.bold(' BUY ');
    case 'PAY':
      return chalk.bgGreen.black.bold(' PAY ');
    case 'BTN':
      return chalk.bgBlue.white.bold(' BTN ');
    case 'MEDIA':
      return chalk.bgWhite.black.bold(' MED ');
    case 'MSG':
      return chalk.bgGray.white(' MSG ');
    case 'ERR':
      return chalk.bgRed.white.bold(' ERR ');
    case 'WARN':
      return chalk.bgYellow.black.bold(' WRN ');
    default:
      return chalk.bgGreen.black.bold(' SYS ');
  }
}

function formatLine({ tag, actor, detail, meta, ms }) {
  const timeStr = chalk.gray(`[${wibTime()}]`);
  const badge = renderBadge(tag);
  const msStr = typeof ms === 'number' ? chalk.gray(` (${ms}ms)`) : '';
  const metaStr = meta ? ` ${chalk.dim('│')} ${meta}` : '';
  return `${timeStr} ${badge} ${actor} ${chalk.dim('»')} ${detail}${metaStr}${msStr}`;
}

export function logInfo(scope, message) {
  console.log(
    `${chalk.gray(`[${wibTime()}]`)} ${renderBadge('SYS')} ${chalk.cyan.bold(scope)} ${chalk.dim('»')} ${chalk.white(message)}`
  );
}

export function logWarn(scope, message) {
  console.warn(
    `${chalk.gray(`[${wibTime()}]`)} ${renderBadge('WARN')} ${chalk.yellow.bold(scope)} ${chalk.dim('»')} ${chalk.yellow(message)}`
  );
}

export function logError(trigger, userId, kind, message) {
  console.error(
    `${chalk.gray(`[${wibTime()}]`)} ${renderBadge('ERR')} ${chalk.red.bold(trigger)} ${chalk.gray(`(uid:${userId} | ${kind})`)} ${chalk.dim('»')} ${chalk.red(truncate(message, 160))}`
  );
}

/**
 * Log transaksi pembelian / checkout / pembayaran dengan warna terstruktur.
 */
export function logPaymentEvent({ stage = 'ORDER', from, userId, item, amount, method, ref, extra }) {
  const actor = from ? formatActor(from) : chalk.white.bold(`uid:${userId ?? '-'}`);
  const itemText = chalk.yellow.bold(truncate(item || 'Produk', 36));
  const amountText = typeof amount === 'number' ? chalk.green.bold(toRupiah(amount)) : '';
  const methodText = method ? chalk.cyan(`[${method}]`) : '';
  const refText = ref ? chalk.gray(`#${ref}`) : '';
  const extraText = extra ? chalk.gray(truncate(extra, 60)) : '';

  const parts = [chalk.magenta.bold(stage), itemText, amountText, methodText, refText, extraText].filter(Boolean);
  console.log(
    formatLine({
      tag: 'PAY',
      actor,
      detail: parts.join(' '),
    })
  );
}

/**
 * Middleware Telegraf yang mencatat setiap command, klik tombol, aksi beli, dan pesan dengan warna & durasi (ms).
 */
export function activityLoggerMiddleware() {
  return async (ctx, next) => {
    const start = Date.now();
    const { tag, detail } = classifyUpdate(ctx);
    const actor = formatActor(ctx?.from);
    const colorDetail =
      tag === 'CMD'
        ? chalk.cyan.bold(detail)
        : tag === 'BUY'
          ? chalk.magenta.bold(detail)
          : tag === 'BTN'
            ? chalk.blueBright(detail)
            : chalk.white(detail);

    try {
      await next();
    } finally {
      const ms = Date.now() - start;
      console.log(formatLine({ tag, actor, detail: colorDetail, ms }));
    }
  };
}

export default {
  formatActor,
  classifyUpdate,
  logInfo,
  logWarn,
  logError,
  logPaymentEvent,
  activityLoggerMiddleware,
};
