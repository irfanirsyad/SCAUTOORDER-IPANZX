import axios from 'axios';
import config from '../config/index.js';
import * as panelRepo from '../storage/repositories/panelRepo.js';
import { runtimeFlags } from '../core/state.js';

const DEFAULT_STARTUP =
  'if [[ -d .git ]] && [[ {{AUTO_UPDATE}} == "1" ]]; then git pull; fi; if [[ ! -z ${NODE_PACKAGES} ]]; then /usr/local/bin/npm install ${NODE_PACKAGES}; fi; if [[ ! -z ${UNNODE_PACKAGES} ]]; then /usr/local/bin/npm uninstall ${UNNODE_PACKAGES}; fi; if [ -f /home/container/package.json ]; then /usr/local/bin/npm install; fi; /usr/local/bin/${CMD_RUN}';

const BAD_EGG =
  /minecraft|paper|spigot|bungee|waterfall|velocity|forge|vanilla|sponge|rust|source|ark|csgo|garry|terraria|mumble|teamspeak|samp|fivem|bedrock|pocketmine|nukkit/i;

function normalizeDomain(domain) {
  return String(domain || '').trim().replace(/\/+$/, '');
}

function buildHeaders(apikey, withJsonContentType = true) {
  const headers = {
    Accept: 'application/json',
    Authorization: `Bearer ${apikey}`,
  };
  if (withJsonContentType) {
    headers['Content-Type'] = 'application/json';
  }
  return headers;
}

/**
 * Load persisted `database/panel_api.json` overrides into `config.panel` if present.
 */
export function loadPanelApi() {
  try {
    const saved = panelRepo.readPanelApi();
    if (saved && saved.domain) {
      Object.assign(config.panel, saved);
    }
    return config.panel;
  } catch (err) {
    console.warn('[pterodactyl] Gagal memuat panel_api.json:', err.message);
    return config.panel;
  }
}

loadPanelApi();

/**
 * Resolve panel configuration for regular (`isLegal = false`) or legal (`isLegal = true`) panel.
 * @param {boolean} [isLegal=false]
 */
export function getPanelConfig(isLegal = false) {
  if (isLegal) {
    const base = config.panellegal || {};
    return {
      ...base,
      domain: normalizeDomain(base.domain),
    };
  }
  const saved = panelRepo.readPanelApi();
  const merged = saved && saved.domain
    ? { ...(config.panel || {}), ...saved }
    : { ...(config.panel || {}) };
  return {
    ...merged,
    domain: normalizeDomain(merged.domain),
  };
}

/**
 * Reset cached egg verification flag (call after panel API settings change).
 */
export function resetBotEggCheck() {
  runtimeFlags.botEggChecked = false;
}

/**
 * Create a Pterodactyl root admin user account.
 * @param {string} username
 * @param {boolean} [isLegal=false]
 */
export async function createAdminAccount(username, isLegal = false) {
  const cfg = getPanelConfig(isLegal);
  try {
    const headers = buildHeaders(cfg.apikey);
    const password = `${username}001`;
    const email = `${String(username).toLowerCase()}@admin.com`;

    const userRes = await axios.post(
      `${cfg.domain}/api/application/users`,
      {
        email,
        username: String(username).toLowerCase(),
        first_name: username,
        last_name: 'Admin',
        language: 'en',
        password,
        root_admin: true,
      },
      { headers }
    );

    const user = userRes.data.attributes;
    return {
      success: true,
      data: {
        id: user.id,
        username: user.username,
        password,
        email: user.email,
        login: cfg.domain,
      },
    };
  } catch (error) {
    console.error('Create Admin Error:', error.response?.data || error.message);
    return {
      success: false,
      msg: error.response?.data?.errors?.[0]?.detail || error.message,
    };
  }
}

/**
 * Fetch all nests and eggs from either regular panel or legal panel.
 * @param {'panel' | 'legal' | boolean} [panelType='panel']
 */
export async function fetchPanelEggs(panelType = 'panel') {
  const isLegal = panelType === 'legal' || panelType === true;
  const cfg = getPanelConfig(isLegal);
  try {
    const headers = buildHeaders(cfg.apikey);
    const nestsRes = await axios.get(`${cfg.domain}/api/application/nests`, { headers });
    const nests = nestsRes.data?.data || [];

    const allEggsArrays = await Promise.all(
      nests.map(async (nest) => {
        try {
          const nestId = nest.attributes.id;
          const nestName = nest.attributes.name;
          const eggRes = await axios.get(
            `${cfg.domain}/api/application/nests/${nestId}/eggs`,
            { headers }
          );
          return (eggRes.data?.data || []).map((e) => ({
            id: e.attributes.id,
            name: e.attributes.name,
            nestName,
            docker_image: e.attributes.docker_image,
            startup: e.attributes.startup,
          }));
        } catch (err) {
          console.warn(`fetchPanelEggs nest ${nest?.attributes?.id} skipped:`, err.message);
          return [];
        }
      })
    );

    return allEggsArrays.flat();
  } catch (err) {
    console.error('fetchPanelEggs error:', err.response?.data || err.message);
    return [];
  }
}

/**
 * Auto-discover the highest-scoring Node.js / Bot egg in a Pterodactyl panel.
 * @param {string} domain
 * @param {string} apikey
 */
export async function discoverBotEgg(domain, apikey) {
  const baseDomain = normalizeDomain(domain);
  const headers = buildHeaders(apikey, false);
  const nestsRes = await axios.get(`${baseDomain}/api/application/nests`, {
    headers,
    timeout: 15000,
  });

  let best = null;
  for (const n of nestsRes.data?.data || []) {
    const nest = n.attributes;
    let eggs = [];
    try {
      const r = await axios.get(
        `${baseDomain}/api/application/nests/${nest.id}/eggs`,
        { headers, timeout: 15000 }
      );
      eggs = (r.data?.data || []).map((e) => e.attributes);
    } catch (err) {
      console.warn(`discoverBotEgg nest ${nest.id} skipped:`, err.message);
    }

    for (const egg of eggs) {
      if (BAD_EGG.test(`${nest.name} ${egg.name}`)) continue;
      let score = 0;
      if (/bot/i.test(nest.name)) score += 4;
      if (/bot/i.test(egg.name)) score += 3;
      if (/node/i.test(egg.name)) score += 3;
      if (/CMD_RUN/.test(egg.startup || '')) score += 5;
      if (/node/i.test(egg.docker_image || '')) score += 1;
      if (score > 0 && (!best || score > best.score)) {
        best = { score, nest, egg };
      }
    }
  }
  return best;
}

/**
 * Ensure the configured regular panel points to a valid Node.js / Bot egg (not Minecraft/game eggs).
 * Persists discovered egg settings into `panelRepo` if overrides file already exists.
 */
export async function ensureBotEgg() {
  const c = getPanelConfig(false);
  if (!/^https:\/\//i.test(c.domain || '') || !/^ptla_/i.test(c.apikey || '')) {
    return { ok: false, msg: 'API panel belum dikonfigurasi' };
  }
  if (runtimeFlags.botEggChecked) {
    return { ok: true };
  }

  try {
    const headers = buildHeaders(c.apikey, false);
    let good = false;

    if (Number(c.nestId) > 0 && Number(c.eggId) > 0) {
      try {
        const [nr, er] = await Promise.all([
          axios.get(`${c.domain}/api/application/nests/${c.nestId}`, { headers, timeout: 15000 }),
          axios.get(`${c.domain}/api/application/nests/${c.nestId}/eggs/${c.eggId}`, { headers, timeout: 15000 }),
        ]);
        const nm = `${nr.data.attributes.name} ${er.data.attributes.name}`;
        good =
          !BAD_EGG.test(nm) &&
          (/bot|node/i.test(nm) || /CMD_RUN/.test(er.data.attributes.startup || ''));
      } catch (err) {
        console.warn('ensureBotEgg existing egg check failed:', err.message);
      }
    }

    if (!good) {
      const best = await discoverBotEgg(c.domain, c.apikey);
      if (!best) {
        return { ok: false, msg: 'Egg BOT (Node.js) tidak ditemukan di panel' };
      }

      const patch = {
        nestId: best.nest.id,
        eggId: best.egg.id,
        image: best.egg.docker_image || c.image,
        startup: best.egg.startup || c.startup,
      };
      Object.assign(config.panel, patch);

      try {
        const existing = panelRepo.readPanelApi();
        if (existing && Object.keys(existing).length > 0) {
          panelRepo.savePanelApi({ ...existing, ...patch });
        }
      } catch (err) {
        console.warn('ensureBotEgg persist panel_api.json warning:', err.message);
      }
    }

    runtimeFlags.botEggChecked = true;
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      msg: e.response?.data?.errors?.[0]?.detail || e.message,
    };
  }
}

async function createPanelServerAccount({
  isLegal = false,
  username,
  ram,
  disk,
  cpu,
  eggId = null,
  dockerImage = null,
  startupCmd = null,
}) {
  let createdUserId = null;
  let cfg = getPanelConfig(isLegal);

  try {
    if (!isLegal && !eggId) {
      const eg = await ensureBotEgg();
      if (!eg.ok) return { success: false, msg: eg.msg };
      cfg = getPanelConfig(false);
    }

    const headers = buildHeaders(cfg.apikey);
    const expired = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
    let startup = startupCmd || DEFAULT_STARTUP;
    const useEgg = eggId || cfg.eggId;
    const eggEnv = {};

    if (!isLegal && !eggId && Number(cfg.nestId) > 0) {
      try {
        const er = await axios.get(
          `${cfg.domain}/api/application/nests/${cfg.nestId}/eggs/${useEgg}?include=variables`,
          { headers, timeout: 15000 }
        );
        const vars = er.data?.attributes?.relationships?.variables?.data || [];
        for (const v of vars) {
          eggEnv[v.attributes.env_variable] = v.attributes.default_value ?? '';
        }
        if (!startupCmd && !vars.some((v) => v.attributes.env_variable === 'CMD_RUN')) {
          startup = er.data.attributes.startup || startup;
        }
      } catch (err) {
        console.warn('createPanelAccount egg variable lookup skipped:', err.message);
      }
    }

    const password = username + Math.random().toString(36).slice(2, 5);
    const email = `${String(username).toLowerCase()}@gmail.com`;

    const userRes = await axios.post(
      `${cfg.domain}/api/application/users`,
      {
        email,
        username: String(username).toLowerCase(),
        first_name: username,
        last_name: 'User',
        language: 'en',
        password,
      },
      { headers }
    );

    const user = userRes.data.attributes;
    createdUserId = user.id;

    await axios.post(
      `${cfg.domain}/api/application/servers`,
      {
        name: `${username} Server`,
        user: user.id,
        egg: useEgg,
        docker_image: dockerImage || cfg.image,
        startup,
        description: expired,
        environment: {
          ...eggEnv,
          INST: 'npm',
          USER_UPLOAD: '0',
          AUTO_UPDATE: '0',
          CMD_RUN: 'npm start',
        },
        limits: { memory: ram, swap: 0, disk, io: 500, cpu },
        feature_limits: { databases: 1, backups: 1, allocations: 1 },
        deploy: { locations: [cfg.locationId], dedicated_ip: false, port_range: [] },
      },
      { headers }
    );

    return {
      success: true,
      data: { username: user.username, password, login: cfg.domain },
    };
  } catch (error) {
    if (createdUserId) {
      try {
        await axios.delete(`${cfg.domain}/api/application/users/${createdUserId}`, {
          headers: buildHeaders(cfg.apikey, false),
        });
      } catch (cleanupErr) {
        console.warn(`Cleanup user ${createdUserId} failed:`, cleanupErr.message);
      }
    }

    const errMsg = error.response?.data?.errors?.[0]?.detail || error.message || '';
    const lower = errMsg.toLowerCase();
    const emailTaken =
      (lower.includes('email') || lower.includes('username')) && lower.includes('taken');

    return { success: false, msg: errMsg, emailTaken };
  }
}

/**
 * Create a regular Pterodactyl user + Bot server.
 */
export async function createPanelAccount(
  username,
  ram,
  disk,
  cpu,
  eggId = null,
  dockerImage = null,
  startupCmd = null
) {
  return createPanelServerAccount({
    isLegal: false,
    username,
    ram,
    disk,
    cpu,
    eggId,
    dockerImage,
    startupCmd,
  });
}

/**
 * Create a legal Pterodactyl user + server.
 */
export async function createPanelLegalAccount(
  username,
  ram,
  disk,
  cpu,
  eggId = null,
  dockerImage = null,
  startupCmd = null
) {
  return createPanelServerAccount({
    isLegal: true,
    username,
    ram,
    disk,
    cpu,
    eggId,
    dockerImage,
    startupCmd,
  });
}

/**
 * Check available unallocated ports/allocations on the configured panel location.
 * @param {boolean} [isLegal=false]
 */
export async function checkOrderPanelStock(isLegal = false) {
  const c = getPanelConfig(isLegal);
  if (
    !/^https:\/\//i.test(c.domain || '') ||
    !/^ptla_/i.test(c.apikey || '') ||
    !Number(c.locationId)
  ) {
    return { available: false, reason: 'API panel belum dikonfigurasi' };
  }

  try {
    const headers = buildHeaders(c.apikey, false);
    const nodes = [];
    for (let page = 1; page <= 20; page += 1) {
      const nodesRes = await axios.get(
        `${c.domain}/api/application/nodes?per_page=100&page=${page}`,
        { headers, timeout: 12000 }
      );
      const matched = (nodesRes.data?.data || [])
        .map((x) => x.attributes)
        .filter((n) => Number(n.location_id) === Number(c.locationId));
      nodes.push(...matched);
      if (page >= Number(nodesRes.data?.meta?.pagination?.total_pages || 1)) break;
    }

    if (!nodes.length) {
      return { available: false, reason: 'Belum ada node pada location panel' };
    }

    let free = 0;
    for (const node of nodes) {
      for (let page = 1; page <= 50; page += 1) {
        const res = await axios.get(
          `${c.domain}/api/application/nodes/${node.id}/allocations?per_page=100&page=${page}`,
          { headers, timeout: 12000 }
        );
        free += (res.data?.data || []).filter(
          (x) => x.attributes && x.attributes.assigned === false
        ).length;
        if (free > 0) return { available: true, free };
        if (page >= Number(res.data?.meta?.pagination?.total_pages || 1)) break;
      }
    }

    return { available: false, reason: 'Semua allocation pada node sedang terpakai' };
  } catch (e) {
    return {
      available: false,
      reason: e.response?.data?.errors?.[0]?.detail || 'Status stok panel tidak dapat diperiksa',
    };
  }
}
