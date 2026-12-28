// server.ts
import http2 from "node:http";
import fs7 from "node:fs";
import path5 from "node:path";
import { fileURLToPath } from "node:url";

// backend/index.ts
import crypto10 from "node:crypto";
import fs6 from "node:fs";
import path4 from "node:path";
import zlib2 from "node:zlib";

// backend/sdk.ts
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
var DATA_DIR = path.resolve(process.cwd(), "data");
var DB_FILE = path.join(DATA_DIR, "db.json");
function loadEnvFile() {
  try {
    const envPath = path.resolve(process.cwd(), ".env");
    if (fs.existsSync(envPath)) {
      const content = fs.readFileSync(envPath, "utf-8");
      for (const line of content.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        const eqIdx = trimmed.indexOf("=");
        if (eqIdx !== -1) {
          const key = trimmed.slice(0, eqIdx).trim();
          let val = trimmed.slice(eqIdx + 1).trim();
          if (val.startsWith('"') && val.endsWith('"') || val.startsWith("'") && val.endsWith("'")) {
            val = val.slice(1, -1);
          }
          if (!process.env[key]) {
            process.env[key] = val;
          }
        }
      }
    }
  } catch {
  }
}
loadEnvFile();
var memoryStore = null;
function getStore() {
  if (memoryStore) return memoryStore;
  try {
    if (fs.existsSync(DB_FILE)) {
      const raw = fs.readFileSync(DB_FILE, "utf-8");
      memoryStore = JSON.parse(raw);
      return memoryStore;
    }
  } catch {
  }
  memoryStore = {};
  return memoryStore;
}
function saveStore(store) {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  fs.writeFileSync(DB_FILE, JSON.stringify(store, null, 2), "utf-8");
}
var pool = null;
var mariaDbReady = false;
var initPromise = null;
function getDbConfig() {
  const host = process.env.DB_HOST || process.env.MYSQL_HOST;
  const user = process.env.DB_USER || process.env.MYSQL_USER;
  const password = process.env.DB_PASSWORD || process.env.MYSQL_PASSWORD || "";
  const database = process.env.DB_NAME || process.env.MYSQL_DATABASE;
  const port = Number(process.env.DB_PORT || process.env.MYSQL_PORT) || 3306;
  if (host && user && database) {
    return { host, user, password, database, port };
  }
  return null;
}
async function initMariaDb() {
  if (mariaDbReady) return true;
  const config = getDbConfig();
  if (!config) return false;
  try {
    const mysql = await import("mysql2/promise");
    if (!pool) {
      pool = mysql.createPool({
        host: config.host,
        user: config.user,
        password: config.password,
        database: config.database,
        port: config.port,
        waitForConnections: true,
        connectionLimit: 15,
        queueLimit: 0,
        enableKeepAlive: true,
        keepAliveInitialDelay: 1e4
      });
    }
    await pool.query(`
            CREATE TABLE IF NOT EXISTS app_records (
                collection VARCHAR(64) NOT NULL,
                id VARCHAR(128) NOT NULL,
                data LONGTEXT NOT NULL,
                created_at BIGINT DEFAULT 0,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (collection, id),
                INDEX idx_created (collection, created_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        `);
    const [rows] = await pool.query("SELECT COUNT(*) as count FROM app_records");
    if (Number(rows[0]?.count || 0) === 0 && fs.existsSync(DB_FILE)) {
      console.log("[MariaDB] Table is empty. Migrating all records from data/db.json into MariaDB...");
      const store = getStore();
      for (const [coll, items] of Object.entries(store)) {
        if (Array.isArray(items) && items.length > 0) {
          for (const rec of items) {
            const id = rec.id || crypto.randomUUID();
            const createdAt = Number(rec.createdAt) || 0;
            await pool.query(
              "INSERT INTO app_records (collection, id, data, created_at) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE data = VALUES(data), created_at = VALUES(created_at)",
              [coll, id, JSON.stringify(rec), createdAt]
            );
          }
        }
      }
      console.log("[MariaDB] Migration from db.json to MariaDB completed successfully.");
    }
    mariaDbReady = true;
    console.log(`[MariaDB] Connected to enterprise database: ${config.database}@${config.host}`);
    return true;
  } catch (e) {
    console.warn("[MariaDB] Notice: Could not connect to MariaDB:", e?.message || e);
    console.warn("[MariaDB] Using local JSON database (data/db.json).");
    mariaDbReady = false;
    return false;
  }
}
async function ensureDb() {
  if (initPromise) return initPromise;
  initPromise = initMariaDb().then(() => {
  });
  return initPromise;
}
var db = {
  async isMariaDbActive() {
    await ensureDb();
    return mariaDbReady;
  },
  async list(collection, options) {
    await ensureDb();
    if (mariaDbReady && pool) {
      try {
        const limit = options?.limit || 5e3;
        const [rows] = await pool.query(
          "SELECT data FROM app_records WHERE collection = ? ORDER BY created_at DESC, id ASC LIMIT ?",
          [collection, limit]
        );
        const items2 = rows.map((r) => JSON.parse(r.data));
        return { items: items2 };
      } catch (e) {
        console.error("[MariaDB Query Error]:", e);
      }
    }
    const store = getStore();
    const list = store[collection] || [];
    const items = options?.limit ? list.slice(0, options.limit) : [...list];
    return { items };
  },
  async add(collection, records) {
    await ensureDb();
    const ids = [];
    if (mariaDbReady && pool) {
      try {
        for (const rec of records) {
          const id = rec.id || crypto.randomUUID();
          const createdAt = Number(rec.createdAt) || Date.now();
          const fullRec = { ...rec, id };
          await pool.query(
            "INSERT INTO app_records (collection, id, data, created_at) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE data = VALUES(data), created_at = VALUES(created_at)",
            [collection, id, JSON.stringify(fullRec), createdAt]
          );
          ids.push(id);
        }
        return ids;
      } catch (e) {
        console.error("[MariaDB Add Error]:", e);
      }
    }
    const store = getStore();
    if (!store[collection]) store[collection] = [];
    for (const rec of records) {
      const id = rec.id || crypto.randomUUID();
      store[collection].push({ ...rec, id });
      ids.push(id);
    }
    saveStore(store);
    return ids;
  },
  async update(collection, id, patch) {
    await ensureDb();
    if (mariaDbReady && pool) {
      try {
        const [rows] = await pool.query(
          "SELECT data FROM app_records WHERE collection = ? AND id = ?",
          [collection, id]
        );
        if (!rows || rows.length === 0) return null;
        const current = JSON.parse(rows[0].data);
        const updated = { ...current, ...patch, id };
        await pool.query(
          "UPDATE app_records SET data = ? WHERE collection = ? AND id = ?",
          [JSON.stringify(updated), collection, id]
        );
        return updated;
      } catch (e) {
        console.error("[MariaDB Update Error]:", e);
      }
    }
    const store = getStore();
    if (!store[collection]) return null;
    const idx = store[collection].findIndex((item) => item.id === id);
    if (idx === -1) return null;
    store[collection][idx] = { ...store[collection][idx], ...patch, id };
    saveStore(store);
    return store[collection][idx];
  },
  async delete(collection, ids) {
    await ensureDb();
    if (mariaDbReady && pool) {
      try {
        if (ids.length === 0) return;
        const placeholders = ids.map(() => "?").join(",");
        await pool.query(
          `DELETE FROM app_records WHERE collection = ? AND id IN (${placeholders})`,
          [collection, ...ids]
        );
        return;
      } catch (e) {
        console.error("[MariaDB Delete Error]:", e);
      }
    }
    const store = getStore();
    if (!store[collection]) return;
    const idSet = new Set(ids);
    store[collection] = store[collection].filter((item) => !idSet.has(item.id));
    saveStore(store);
  }
};
function json(data, status = 200) {
  return { status, body: data };
}
function error(message, status = 400) {
  return { status, body: { error: message } };
}
function matchPattern(pattern, pathname) {
  const pParts = pattern.split("/").filter(Boolean);
  const uParts = pathname.split("/").filter(Boolean);
  if (pParts.length !== uParts.length) return null;
  const params = {};
  for (let i = 0; i < pParts.length; i++) {
    const p = pParts[i];
    const u = uParts[i];
    if (p.startsWith(":")) {
      params[p.slice(1)] = decodeURIComponent(u);
    } else if (p !== u) {
      return null;
    }
  }
  return params;
}
async function readJsonBody(req) {
  if (req.method === "GET" || req.method === "HEAD") return {};
  return new Promise((resolve3) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
    });
    req.on("end", () => {
      if (!raw) return resolve3({});
      try {
        resolve3(JSON.parse(raw));
      } catch {
        resolve3({});
      }
    });
    req.on("error", () => resolve3({}));
  });
}
function router(routes) {
  const compiled = Object.entries(routes).map(([key, handlers]) => {
    const [method, ...pathRest] = key.trim().split(/\s+/);
    return {
      method: method.toUpperCase(),
      pattern: pathRest.join(" "),
      handlers
    };
  });
  compiled.sort((a, b) => {
    const aParts = a.pattern.split("/").filter(Boolean);
    const bParts = b.pattern.split("/").filter(Boolean);
    if (aParts.length !== bParts.length) return bParts.length - aParts.length;
    for (let i = 0; i < aParts.length; i++) {
      const aParam = aParts[i].startsWith(":");
      const bParam = bParts[i].startsWith(":");
      if (aParam !== bParam) {
        return aParam ? 1 : -1;
      }
    }
    return 0;
  });
  return async (req, res, next) => {
    const urlStr = req.url || "/";
    if (!urlStr.startsWith("/api/")) {
      if (next) return next();
      return;
    }
    const parsedUrl = new URL(urlStr, "http://localhost");
    const method = (req.method || "GET").toUpperCase();
    for (const route of compiled) {
      if (route.method !== method) continue;
      const params = matchPattern(route.pattern, parsedUrl.pathname);
      if (!params) continue;
      try {
        const body = await readJsonBody(req);
        const query = {};
        parsedUrl.searchParams.forEach((v, k) => {
          query[k] = v;
        });
        let lastResult = { status: 200, body: {} };
        for (const fn of route.handlers) {
          lastResult = await fn({ params, body, query });
        }
        res.statusCode = lastResult.status;
        if (lastResult.rawBuffer) {
          const extraHeaders = lastResult.headers || {};
          for (const [hk, hv] of Object.entries(extraHeaders)) {
            res.setHeader(hk, String(hv));
          }
          res.setHeader("Content-Type", lastResult.contentType || "application/octet-stream");
          res.end(lastResult.rawBuffer);
          return;
        }
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.end(JSON.stringify(lastResult.body));
        return;
      } catch (err) {
        res.statusCode = 500;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.end(JSON.stringify({ error: err?.message || "Internal server error" }));
        return;
      }
    }
    res.statusCode = 404;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: "Not found" }));
  };
}

// node_modules/nodemailer/dist/esm/mailer/index.js
import { EventEmitter } from "node:events";

// node_modules/nodemailer/dist/esm/shared/url.js
import net from "node:net";
import urllib from "node:url";

// node_modules/nodemailer/dist/esm/punycode/index.js
var maxInt = 2147483647;
var base = 36;
var tMin = 1;
var tMax = 26;
var skew = 38;
var damp = 700;
var initialBias = 72;
var initialN = 128;
var delimiter = "-";
var regexPunycode = /^xn--/;
var regexNonASCII = /[^\0-\x7F]/;
var regexSeparators = /[\x2E\u3002\uFF0E\uFF61]/g;
var errors = {
  overflow: "Overflow: input needs wider integers to process",
  "not-basic": "Illegal input >= 0x80 (not a basic code point)",
  "invalid-input": "Invalid input"
};
var baseMinusTMin = base - tMin;
var floor = Math.floor;
var stringFromCharCode = String.fromCharCode;
function error2(type) {
  throw new RangeError(errors[type]);
}
function map(array, callback) {
  const result = [];
  let length = array.length;
  while (length--) {
    result[length] = callback(array[length]);
  }
  return result;
}
function mapDomain(domain, callback) {
  const parts = domain.split("@");
  let result = "";
  if (parts.length > 1) {
    result = parts[0] + "@";
    domain = parts[1];
  }
  domain = domain.replace(regexSeparators, ".");
  const labels = domain.split(".");
  const encoded = map(labels, callback).join(".");
  return result + encoded;
}
function ucs2decode(string) {
  const output = [];
  let counter = 0;
  const length = string.length;
  while (counter < length) {
    const value = string.charCodeAt(counter++);
    if (value >= 55296 && value <= 56319 && counter < length) {
      const extra = string.charCodeAt(counter++);
      if ((extra & 64512) == 56320) {
        output.push(((value & 1023) << 10) + (extra & 1023) + 65536);
      } else {
        output.push(value);
        counter--;
      }
    } else {
      output.push(value);
    }
  }
  return output;
}
var basicToDigit = function(codePoint) {
  if (codePoint >= 48 && codePoint < 58) {
    return 26 + (codePoint - 48);
  }
  if (codePoint >= 65 && codePoint < 91) {
    return codePoint - 65;
  }
  if (codePoint >= 97 && codePoint < 123) {
    return codePoint - 97;
  }
  return base;
};
var digitToBasic = function(digit, flag) {
  return digit + 22 + 75 * Number(digit < 26) - (Number(flag != 0) << 5);
};
var adapt = function(delta, numPoints, firstTime) {
  let k = 0;
  delta = firstTime ? floor(delta / damp) : delta >> 1;
  delta += floor(delta / numPoints);
  for (
    ;
    /* no initialization */
    delta > baseMinusTMin * tMax >> 1;
    k += base
  ) {
    delta = floor(delta / baseMinusTMin);
  }
  return floor(k + (baseMinusTMin + 1) * delta / (delta + skew));
};
var decode = function(input) {
  const output = [];
  const inputLength = input.length;
  let i = 0;
  let n = initialN;
  let bias = initialBias;
  let basic = input.lastIndexOf(delimiter);
  if (basic < 0) {
    basic = 0;
  }
  for (let j = 0; j < basic; ++j) {
    if (input.charCodeAt(j) >= 128) {
      error2("not-basic");
    }
    output.push(input.charCodeAt(j));
  }
  for (let index = basic > 0 ? basic + 1 : 0; index < inputLength; ) {
    const oldi = i;
    for (let w = 1, k = base; ; k += base) {
      if (index >= inputLength) {
        error2("invalid-input");
      }
      const digit = basicToDigit(input.charCodeAt(index++));
      if (digit >= base) {
        error2("invalid-input");
      }
      if (digit > floor((maxInt - i) / w)) {
        error2("overflow");
      }
      i += digit * w;
      const t = k <= bias ? tMin : k >= bias + tMax ? tMax : k - bias;
      if (digit < t) {
        break;
      }
      const baseMinusT = base - t;
      if (w > floor(maxInt / baseMinusT)) {
        error2("overflow");
      }
      w *= baseMinusT;
    }
    const out = output.length + 1;
    bias = adapt(i - oldi, out, oldi == 0);
    if (floor(i / out) > maxInt - n) {
      error2("overflow");
    }
    n += floor(i / out);
    i %= out;
    output.splice(i++, 0, n);
  }
  return String.fromCodePoint(...output);
};
var encode = function(input) {
  const output = [];
  const codePoints = ucs2decode(input);
  const inputLength = codePoints.length;
  let n = initialN;
  let delta = 0;
  let bias = initialBias;
  for (const currentValue of codePoints) {
    if (currentValue < 128) {
      output.push(stringFromCharCode(currentValue));
    }
  }
  const basicLength = output.length;
  let handledCPCount = basicLength;
  if (basicLength) {
    output.push(delimiter);
  }
  while (handledCPCount < inputLength) {
    let m = maxInt;
    for (const currentValue of codePoints) {
      if (currentValue >= n && currentValue < m) {
        m = currentValue;
      }
    }
    const handledCPCountPlusOne = handledCPCount + 1;
    if (m - n > floor((maxInt - delta) / handledCPCountPlusOne)) {
      error2("overflow");
    }
    delta += (m - n) * handledCPCountPlusOne;
    n = m;
    for (const currentValue of codePoints) {
      if (currentValue < n && ++delta > maxInt) {
        error2("overflow");
      }
      if (currentValue === n) {
        let q2 = delta;
        for (let k = base; ; k += base) {
          const t = k <= bias ? tMin : k >= bias + tMax ? tMax : k - bias;
          if (q2 < t) {
            break;
          }
          const qMinusT = q2 - t;
          const baseMinusT = base - t;
          output.push(stringFromCharCode(digitToBasic(t + qMinusT % baseMinusT, 0)));
          q2 = floor(qMinusT / baseMinusT);
        }
        output.push(stringFromCharCode(digitToBasic(q2, 0)));
        bias = adapt(delta, handledCPCountPlusOne, handledCPCount === basicLength);
        delta = 0;
        ++handledCPCount;
      }
    }
    ++delta;
    ++n;
  }
  return output.join("");
};
var toUnicode = function(input) {
  return mapDomain(input, function(string) {
    return regexPunycode.test(string) ? decode(string.slice(4).toLowerCase()) : string;
  });
};
var toASCII = function(input) {
  return mapDomain(input, function(string) {
    return regexNonASCII.test(string) ? "xn--" + encode(string) : string;
  });
};

// node_modules/nodemailer/dist/esm/shared/url.js
var SLASHLESS_AUTHORITY = /^([a-zA-Z][a-zA-Z0-9+.-]*:)(?!\/\/)([\s\S]+)$/;
function stripSurroundingWhitespace(input) {
  let start = 0;
  let end = input.length;
  while (start < end && input.charCodeAt(start) <= 32) {
    start++;
  }
  while (end > start && input.charCodeAt(end - 1) <= 32) {
    end--;
  }
  return input.slice(start, end);
}
var LEGACY_TRIM = /^[\x00-\x20\u00a0\ufeff]+/;
var AUTHORITY = /^([a-zA-Z0-9+.-]+:)?[\\/]{2}([^\\/?#]*)/;
var FORBIDDEN_HOST_CHARS = /[\x00-\x20#/:<>?@[\\\]^|\x7f]/;
var CONTROL_CHARS = /[\x00-\x1f\x7f]/;
function invalidUrl(input) {
  const err = new TypeError("Invalid URL");
  err.code = "ERR_INVALID_URL";
  err.input = input;
  return err;
}
function legacyParse(input, parseQueryString, whatwgError, slashesDenoteHost) {
  const parsed = urllib.parse(input, parseQueryString, slashesDenoteHost);
  const authority = AUTHORITY.exec(input.replace(LEGACY_TRIM, ""));
  if (authority && (authority[1] || parsed.hostname !== null)) {
    const written = authority[2].slice(authority[2].lastIndexOf("@") + 1);
    if (!written || CONTROL_CHARS.test(written) || (parsed.host || "").toLowerCase() !== toASCII(written.toLowerCase())) {
      throw whatwgError;
    }
    if (written.charAt(0) === "[" && !net.isIPv6(written.slice(1, written.indexOf("]")))) {
      throw whatwgError;
    }
  } else if (parsed.hostname !== null) {
    throw whatwgError;
  }
  const legacyAuth = parsed.auth === null || parsed.auth === void 0 ? null : parsed.auth.split(":");
  const result = parsed;
  result.username = legacyAuth ? legacyAuth.shift() : null;
  result.password = legacyAuth && legacyAuth.length ? legacyAuth.join(":") : null;
  return result;
}
function safeDecode(str) {
  try {
    return decodeURIComponent(str);
  } catch (_err) {
    return str;
  }
}
function normalizeHostname(raw, href) {
  const hostname = raw || "";
  if (!hostname) {
    return "";
  }
  if (hostname.charAt(0) === "[" && hostname.charAt(hostname.length - 1) === "]") {
    return hostname.slice(1, -1);
  }
  const decoded = safeDecode(hostname);
  const mapped = FORBIDDEN_HOST_CHARS.test(decoded) ? "" : urllib.domainToASCII(decoded);
  if (!mapped) {
    throw invalidUrl(href);
  }
  return mapped;
}
var parse = (input, parseQueryString) => {
  input = stripSurroundingWhitespace(input || "");
  const slashless = SLASHLESS_AUTHORITY.exec(input);
  const normalized2 = slashless ? slashless[1] + "//" + slashless[2] : input;
  let u;
  try {
    u = new URL(normalized2);
  } catch (err) {
    return legacyParse(normalized2, parseQueryString, err);
  }
  const hostname = normalizeHostname(u.hostname, u.href);
  const port = u.port || null;
  const pathname = u.pathname || null;
  const search = u.search || null;
  let auth = null;
  let username = null;
  let password = null;
  if (u.username || u.password) {
    username = safeDecode(u.username);
    password = u.password ? safeDecode(u.password) : null;
    auth = username + (password !== null ? ":" + password : "");
  }
  let query;
  if (parseQueryString) {
    const parsed = /* @__PURE__ */ Object.create(null);
    u.searchParams.forEach((value, key) => {
      if (Object.prototype.hasOwnProperty.call(parsed, key)) {
        const existing = parsed[key];
        if (Array.isArray(existing)) {
          existing.push(value);
        } else {
          parsed[key] = [existing, value];
        }
      } else {
        parsed[key] = value;
      }
    });
    query = parsed;
  } else {
    query = search ? search.slice(1) : null;
  }
  return {
    protocol: u.protocol || null,
    host: u.host || null,
    hostname,
    port,
    pathname,
    search,
    path: (pathname || "") + (search || "") || null,
    href: u.href,
    auth,
    username,
    password,
    query
  };
};
var resolve = (from, to) => {
  try {
    return new URL(to, from).href;
  } catch (err) {
    legacyParse(from, false, err, true);
    legacyParse(to, false, err, true);
    return urllib.resolve(from, to);
  }
};

// node_modules/nodemailer/dist/esm/shared/index.js
import util from "node:util";
import fs2 from "node:fs";

// node_modules/nodemailer/dist/esm/fetch/index.js
import http from "node:http";
import https from "node:https";
import zlib from "node:zlib";
import { PassThrough } from "node:stream";

// node_modules/nodemailer/dist/esm/fetch/cookies.js
import net2 from "node:net";
var SESSION_TIMEOUT = 1800;
var Cookies = class {
  constructor(options) {
    this.options = options || {};
    this.cookies = [];
  }
  /**
   * Stores a cookie string to the cookie storage
   *
   * @param cookieStr Value from the 'Set-Cookie:' header
   * @param url Current URL
   */
  set(cookieStr, url) {
    const urlparts = parse(url || "");
    const cookie = this.parse(cookieStr);
    let domain;
    if (cookie.domain) {
      domain = cookie.domain.replace(/^\./, "");
      if (
        // can't be valid if the requested domain is shorter than current hostname
        urlparts.hostname.length < domain.length || // a top level domain is not a valid scope, 'Domain=com' would otherwise be
        // sent to every .com host. A trailing dot does not make 'com.' any better
        domain.indexOf(".") < 0 || domain.endsWith(".") || // an IP address has no subdomains, so cookies set on it stay host-only
        net2.isIP(urlparts.hostname) || // prefix domains with dot to be sure that partial matches are not used
        !("." + urlparts.hostname).endsWith("." + domain)
      ) {
        cookie.domain = urlparts.hostname;
      }
    } else {
      cookie.domain = urlparts.hostname;
    }
    if (!cookie.path) {
      cookie.path = this.getPath(urlparts.pathname);
    }
    if (!cookie.expires) {
      cookie.expires = new Date(Date.now() + (Number(this.options.sessionTimeout || SESSION_TIMEOUT) || SESSION_TIMEOUT) * 1e3);
    }
    return this.add(cookie);
  }
  /**
   * Returns cookie string for the 'Cookie:' header.
   *
   * @param url URL to check for
   * @returns Cookie header or empty string if no matches were found
   */
  get(url) {
    return this.list(url).map((cookie) => cookie.name + "=" + cookie.value).join("; ");
  }
  /**
   * Lists all valied cookie objects for the specified URL
   *
   * @param url URL to check for
   * @returns An array of cookie objects
   */
  list(url) {
    const result = [];
    for (let i = this.cookies.length - 1; i >= 0; i--) {
      const cookie = this.cookies[i];
      if (this.isExpired(cookie)) {
        this.cookies.splice(i, 1);
        continue;
      }
      if (this.match(cookie, url)) {
        result.unshift(cookie);
      }
    }
    return result;
  }
  /**
   * Parses cookie string from the 'Set-Cookie:' header
   *
   * @param cookieStr String from the 'Set-Cookie:' header
   * @returns Cookie object
   */
  parse(cookieStr) {
    const cookie = {};
    let hasNameValue = false;
    (cookieStr || "").toString().split(";").forEach((cookiePart) => {
      if (!cookiePart.trim()) {
        return;
      }
      const valueParts = cookiePart.split("=");
      const name2 = valueParts.shift().trim();
      let value = valueParts.join("=").trim();
      let domain;
      if (!hasNameValue) {
        hasNameValue = true;
        if (name2) {
          cookie.name = name2;
          cookie.value = value;
        }
        return;
      }
      switch (name2.toLowerCase()) {
        case "expires": {
          const expires = new Date(value);
          if (expires.toString() !== "Invalid Date") {
            cookie.expires = expires;
          }
          break;
        }
        case "path":
          cookie.path = value;
          break;
        case "domain":
          domain = value.toLowerCase();
          if (domain.length && domain.charAt(0) !== ".") {
            domain = "." + domain;
          }
          cookie.domain = domain;
          break;
        case "max-age":
          cookie.expires = new Date(Date.now() + (Number(value) || 0) * 1e3);
          break;
        case "secure":
          cookie.secure = true;
          break;
        case "httponly":
          cookie.httponly = true;
          break;
      }
    });
    return cookie;
  }
  /**
   * Checks if a cookie object is valid for a specified URL
   *
   * @param cookie Cookie object
   * @param url URL to check for
   * @returns true if cookie is valid for specifiec URL
   */
  match(cookie, url) {
    const urlparts = parse(url || "");
    if (urlparts.hostname !== cookie.domain && (cookie.domain.charAt(0) !== "." || ("." + urlparts.hostname).substr(-cookie.domain.length) !== cookie.domain)) {
      return false;
    }
    const pathname = urlparts.pathname || "/";
    const cookiePath = cookie.path;
    const pathMatches = pathname === cookiePath || pathname.startsWith(cookiePath) && (cookiePath.endsWith("/") || pathname.charAt(cookiePath.length) === "/");
    if (!pathMatches) {
      return false;
    }
    if (cookie.secure && urlparts.protocol !== "https:") {
      return false;
    }
    return true;
  }
  /**
   * Adds (or updates/removes if needed) a cookie object to the cookie storage
   *
   * @param cookie Cookie value to be stored
   */
  add(cookie) {
    if (!cookie || !cookie.name) {
      return false;
    }
    for (let i = 0, len = this.cookies.length; i < len; i++) {
      if (this.compare(this.cookies[i], cookie)) {
        if (this.isExpired(cookie)) {
          this.cookies.splice(i, 1);
          return false;
        }
        this.cookies[i] = cookie;
        return true;
      }
    }
    if (!this.isExpired(cookie)) {
      this.cookies.push(cookie);
    }
    return true;
  }
  /**
   * Checks if two cookie objects are the same
   *
   * @param a Cookie to check against
   * @param b Cookie to check against
   * @returns True, if the cookies are the same
   */
  compare(a, b) {
    return a.name === b.name && a.path === b.path && a.domain === b.domain && a.secure === b.secure && a.httponly === b.httponly;
  }
  /**
   * Checks if a cookie is expired
   *
   * @param cookie Cookie object to check against
   * @returns True, if the cookie is expired
   */
  isExpired(cookie) {
    return cookie.expires && cookie.expires < /* @__PURE__ */ new Date() || !cookie.value;
  }
  /**
   * Returns the default path for an URL path argument, the default-path of
   * RFC 6265 section 5.1.4. A cookie that carries no Path attribute is scoped
   * to the directory of the URL it was set from
   *
   * @param pathname
   * @returns Default path
   */
  getPath(pathname) {
    const pathParts = (pathname || "/").split("/");
    pathParts.pop();
    const path6 = pathParts.join("/").trim();
    if (path6.charAt(0) !== "/") {
      return "/";
    }
    return path6;
  }
};
var cookies_default = Cookies;

// node_modules/nodemailer/dist/esm/package-info.js
var name = "nodemailer";
var version = "10.2.1";
var homepage = "https://nodemailer.com/";

// node_modules/nodemailer/dist/esm/fetch/index.js
import net3 from "node:net";

// node_modules/nodemailer/dist/esm/errors.js
var ECONNECTION = "ECONNECTION";
var ETIMEDOUT = "ETIMEDOUT";
var ESOCKET = "ESOCKET";
var EENVELOPE = "EENVELOPE";
var EMESSAGE = "EMESSAGE";
var ESTREAM = "ESTREAM";
var ENOAUTH = "ENOAUTH";
var EOAUTH2 = "EOAUTH2";
var EMAXLIMIT = "EMAXLIMIT";
var EMAXRECIPIENTS = "EMAXRECIPIENTS";
var ESENDMAIL = "ESENDMAIL";
var ESES = "ESES";
var ECONFIG = "ECONFIG";
var EPROXY = "EPROXY";
var EFILEACCESS = "EFILEACCESS";
var EURLACCESS = "EURLACCESS";
var EFETCH = "EFETCH";
var isTransientError = (err) => err.responseCode === 421 || err.code === ECONNECTION || err.code === ESOCKET || err.code === ETIMEDOUT;
var isPermanentResponseCode = (responseCode) => responseCode >= 500 && responseCode < 600 && responseCode !== 503;
var ERR_ACCESS_DENIED = "ERR_ACCESS_DENIED";

// node_modules/nodemailer/dist/esm/shared/objects.js
var isProtoKey = (key) => key === "__proto__";
var copyOwnKeys = (target, source, skip) => {
  Object.keys(source || {}).forEach((key) => {
    if (isProtoKey(key) || skip && skip(key)) {
      return;
    }
    target[key] = source[key];
  });
  return target;
};

// node_modules/nodemailer/dist/esm/fetch/index.js
var MAX_REDIRECTS = 5;
var DEFAULT_TIMEOUT = 60 * 1e3;
var DEFAULT_MAX_TIME = 2 * 60 * 1e3;
var DEFAULT_MAX_BYTES = 64 * 1024 * 1024;
var TLS_OPTION_KEYS = [
  "ALPNProtocols",
  "ca",
  "cert",
  "checkServerIdentity",
  "ciphers",
  "crl",
  "dhparam",
  "ecdhCurve",
  "honorCipherOrder",
  "key",
  "maxVersion",
  "minVersion",
  "passphrase",
  "pfx",
  "rejectUnauthorized",
  "secureContext",
  "secureOptions",
  "secureProtocol",
  "servername",
  "sessionIdContext",
  "sigalgs"
];
function setFetchCode(err) {
  if (err.code !== ERR_ACCESS_DENIED) {
    err.code = EFETCH;
  }
}
function parseFetchUrl(url) {
  let parsed;
  try {
    parsed = parse(url);
  } catch (_err) {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return false;
  }
  return parsed;
}
function fetchPort(parsed) {
  return parsed.port ? Number(parsed.port) : parsed.protocol === "https:" ? 443 : 80;
}
function nmfetch(url, options) {
  options = options || {};
  options.fetchRes = options.fetchRes || new PassThrough();
  options.cookies = options.cookies || new cookies_default();
  options.redirects = options.redirects || 0;
  options.maxRedirects = isNaN(options.maxRedirects) ? MAX_REDIRECTS : options.maxRedirects;
  if (!options.deadline) {
    options.maxTime = typeof options.maxTime === "number" && options.maxTime >= 0 ? options.maxTime : DEFAULT_MAX_TIME;
    options.deadline = options.maxTime ? Date.now() + options.maxTime : 0;
  }
  const fetchRes = options.fetchRes;
  const parsed = parseFetchUrl(url);
  if (!parsed) {
    if (options.body && typeof options.body.destroy === "function") {
      options.body.on("error", () => false);
      options.body.destroy();
    }
    setImmediate(() => {
      const err = new Error("Unsupported protocol for URL " + url);
      err.code = EFETCH;
      err.sourceUrl = url;
      fetchRes.emit("error", err);
    });
    return fetchRes;
  }
  if (options.cookie) {
    [].concat(options.cookie || []).forEach((cookie) => {
      options.cookies.set(cookie, url);
    });
    options.cookie = false;
  }
  let method = (options.method || "").toString().trim().toUpperCase() || "GET";
  let finished3 = false;
  let cookies;
  let body;
  const handler2 = parsed.protocol === "https:" ? https : http;
  const headers = {
    "accept-encoding": "gzip,deflate",
    "user-agent": "nodemailer/" + version
  };
  Object.keys(options.headers || {}).forEach((key) => {
    if (isProtoKey(key.toLowerCase().trim())) {
      return;
    }
    headers[key.toLowerCase().trim()] = options.headers[key];
  });
  if (options.userAgent) {
    headers["user-agent"] = options.userAgent;
  }
  if (parsed.auth) {
    headers.Authorization = "Basic " + Buffer.from(parsed.auth).toString("base64");
  }
  if (cookies = options.cookies.get(url)) {
    headers.cookie = cookies;
  }
  if (options.body) {
    if (options.contentType !== false) {
      headers["Content-Type"] = options.contentType || "application/x-www-form-urlencoded";
    }
    if (typeof options.body.pipe === "function") {
      headers["Transfer-Encoding"] = "chunked";
      body = options.body;
      body.on("error", (err) => {
        if (finished3) {
          return;
        }
        finished3 = true;
        setFetchCode(err);
        err.sourceUrl = url;
        fetchRes.emit("error", err);
      });
    } else {
      if (options.body instanceof Buffer) {
        body = options.body;
      } else if (typeof options.body === "object") {
        try {
          body = Buffer.from(Object.keys(options.body).map((key) => {
            const value = options.body[key].toString().trim();
            return encodeURIComponent(key) + "=" + encodeURIComponent(value);
          }).join("&"));
        } catch (E) {
          finished3 = true;
          E.code = EFETCH;
          E.sourceUrl = url;
          setImmediate(() => fetchRes.emit("error", E));
          return fetchRes;
        }
      } else {
        body = Buffer.from(options.body.toString().trim());
      }
      headers["Content-Type"] = options.contentType || "application/x-www-form-urlencoded";
      headers["Content-Length"] = body.length;
    }
    method = (options.method || "").toString().trim().toUpperCase() || "POST";
  }
  let req;
  const reqOptions = {
    method,
    host: parsed.hostname,
    path: parsed.path,
    port: fetchPort(parsed),
    headers,
    // Validate TLS certificates by default. Callers that genuinely need to
    // reach a self-signed/internal host opt out explicitly with
    // options.tls = { rejectUnauthorized: false }.
    rejectUnauthorized: true,
    agent: false
  };
  if (options.tls) {
    Object.keys(options.tls).forEach((key) => {
      if (TLS_OPTION_KEYS.includes(key)) {
        reqOptions[key] = options.tls[key];
      }
    });
  }
  if (parsed.protocol === "https:" && parsed.hostname && parsed.hostname !== reqOptions.host && !net3.isIP(parsed.hostname) && !reqOptions.servername) {
    reqOptions.servername = parsed.hostname;
  }
  try {
    req = handler2.request(reqOptions);
  } catch (E) {
    finished3 = true;
    setImmediate(() => {
      setFetchCode(E);
      E.sourceUrl = url;
      fetchRes.emit("error", E);
    });
    return fetchRes;
  }
  let deadlineTimer;
  const clearDeadline = () => {
    if (deadlineTimer) {
      clearTimeout(deadlineTimer);
      deadlineTimer = void 0;
    }
  };
  const fail = (err, sourceUrl = url) => {
    if (finished3) {
      return;
    }
    finished3 = true;
    clearDeadline();
    setFetchCode(err);
    err.sourceUrl = sourceUrl;
    fetchRes.emit("error", err);
    req.abort();
  };
  const timeout = typeof options.timeout === "number" && options.timeout >= 0 ? options.timeout : DEFAULT_TIMEOUT;
  if (timeout) {
    req.setTimeout(timeout, () => fail(new Error("Request Timeout")));
  }
  if (options.deadline) {
    deadlineTimer = setTimeout(() => fail(new Error("Request exceeded the allowed " + options.maxTime + " ms")), Math.max(options.deadline - Date.now(), 1));
    deadlineTimer.unref();
  }
  req.on("error", (err) => fail(err));
  fetchRes.once("close", () => {
    clearDeadline();
    if (finished3 || fetchRes.readableEnded) {
      return;
    }
    finished3 = true;
    req.destroy();
  });
  req.on("response", (res) => {
    let inflate;
    if (finished3) {
      return;
    }
    switch (res.headers["content-encoding"]) {
      case "gzip":
      case "deflate":
        inflate = zlib.createUnzip();
        break;
    }
    if (res.headers["set-cookie"]) {
      [].concat(res.headers["set-cookie"] || []).forEach((cookie) => {
        options.cookies.set(cookie, url);
      });
    }
    if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
      options.redirects++;
      if (options.redirects > options.maxRedirects) {
        return fail(new Error("Maximum redirect count exceeded"));
      }
      options.method = "GET";
      options.body = false;
      let redirectUrl;
      try {
        redirectUrl = resolve(url, res.headers.location);
      } catch (_err) {
        redirectUrl = res.headers.location;
      }
      const redirectParsed = parseFetchUrl(redirectUrl);
      if (!redirectParsed) {
        return fail(new Error("Unsupported protocol for URL " + redirectUrl), redirectUrl);
      }
      const crossOrigin = redirectParsed.protocol !== parsed.protocol || redirectParsed.hostname !== parsed.hostname || fetchPort(redirectParsed) !== fetchPort(parsed);
      if (options.headers && crossOrigin) {
        const sensitive = ["authorization", "cookie", "proxy-authorization"];
        Object.keys(options.headers).forEach((key) => {
          if (sensitive.includes(key.toLowerCase().trim())) {
            delete options.headers[key];
          }
        });
      }
      finished3 = true;
      clearDeadline();
      res.resume();
      req.abort();
      return nmfetch(redirectUrl, options);
    }
    fetchRes.statusCode = res.statusCode;
    fetchRes.headers = res.headers;
    if (res.statusCode >= 300 && !options.allowErrorResponse) {
      return fail(new Error("Invalid status code " + res.statusCode));
    }
    res.on("error", (err) => fail(err));
    res.once("end", () => clearDeadline());
    const maxBytes = typeof options.maxBytes === "number" && options.maxBytes > 0 ? options.maxBytes : DEFAULT_MAX_BYTES;
    const source = inflate || res;
    let received = 0;
    source.on("data", (chunk) => {
      received += chunk.length;
      if (received <= maxBytes || finished3) {
        return;
      }
      source.unpipe(fetchRes);
      fail(new Error("Response size exceeds the allowed " + maxBytes + " bytes"));
    });
    if (inflate) {
      res.pipe(inflate).pipe(fetchRes);
      inflate.on("error", (err) => fail(err));
    } else {
      res.pipe(fetchRes);
    }
  });
  setImmediate(() => {
    if (body) {
      try {
        if (typeof body.pipe === "function") {
          return body.pipe(req);
        }
        req.write(body);
      } catch (err) {
        return fail(err);
      }
    }
    req.end();
  });
  return fetchRes;
}
nmfetch.Cookies = cookies_default;
nmfetch.DEFAULT_TIMEOUT = DEFAULT_TIMEOUT;
nmfetch.DEFAULT_MAX_TIME = DEFAULT_MAX_TIME;
var fetch_default = nmfetch;

// node_modules/nodemailer/dist/esm/shared/index.js
import dns from "node:dns";
import net4 from "node:net";
import os from "node:os";
import { finished } from "node:stream";
var DNS_TTL = 5 * 60 * 1e3;
var CACHE_CLEANUP_INTERVAL = 30 * 1e3;
var MAX_CACHE_SIZE = 1e3;
var lastCacheCleanup = 0;
var networkInterfaces;
var networkInterfacesRead = false;
var _readNetworkInterfaces = () => {
  if (!networkInterfacesRead) {
    networkInterfacesRead = true;
    try {
      networkInterfaces = os.networkInterfaces();
    } catch (_err) {
    }
  }
  return networkInterfaces;
};
var isFamilySupported = (family, allowInternal) => {
  const addresses = Object.values(_readNetworkInterfaces() || {}).flat();
  if (!addresses.length) {
    return true;
  }
  return addresses.filter((i) => !i.internal || allowInternal).some((i) => i.family === "IPv" + family || i.family === family);
};
var resolve2 = (family, hostname, options, callback) => {
  options = options || {};
  if (!isFamilySupported(family, options.allowInternalNetworkInterfaces)) {
    callback(null, []);
    return null;
  }
  const dnsResolver = dns.Resolver ? new dns.Resolver(options) : dns;
  dnsResolver["resolve" + family](hostname, (err, addresses) => {
    if (err) {
      switch (err.code) {
        case dns.NODATA:
        case dns.NOTFOUND:
        case dns.NOTIMP:
        case dns.SERVFAIL:
        case dns.CONNREFUSED:
        case dns.REFUSED:
        case "EAI_AGAIN":
          return callback(null, []);
      }
      return callback(err);
    }
    return callback(null, Array.isArray(addresses) ? addresses : [].concat(addresses || []));
  });
  return dns.Resolver ? dnsResolver : null;
};
var dnsCache = /* @__PURE__ */ new Map();
var formatDNSValue = (value, extra) => {
  if (!value) {
    return Object.assign({}, extra || {});
  }
  const addresses = value.addresses || [];
  const host = addresses.length > 0 ? addresses[Math.floor(Math.random() * addresses.length)] : null;
  return Object.assign({
    host,
    // Include all addresses for connection fallback support
    _addresses: addresses
  }, extra || {});
};
var resolveHostname = (options, callback) => {
  options = options || {};
  if (!options.host && options.servername) {
    options.host = options.servername;
  }
  if (!options.host || net4.isIP(options.host)) {
    const value = {
      addresses: [options.host]
    };
    return callback(null, formatDNSValue(value, {
      servername: options.servername || false,
      cached: false
    }));
  }
  const host = options.host;
  const servername = options.servername || host;
  let cached;
  if (dnsCache.has(options.host)) {
    cached = dnsCache.get(options.host);
    const now = Date.now();
    if (now - lastCacheCleanup > CACHE_CLEANUP_INTERVAL) {
      lastCacheCleanup = now;
      for (const [host2, entry] of dnsCache.entries()) {
        if (entry.expires && entry.expires < now) {
          dnsCache.delete(host2);
        }
      }
      if (dnsCache.size > MAX_CACHE_SIZE) {
        const toDelete = Math.floor(MAX_CACHE_SIZE * 0.1);
        const keys = Array.from(dnsCache.keys()).slice(0, toDelete);
        keys.forEach((key) => dnsCache.delete(key));
      }
    }
    if (!cached.expires || cached.expires >= now) {
      return callback(null, formatDNSValue(cached.value, {
        servername,
        cached: true
      }));
    }
  }
  let responded = false;
  let deadline;
  const respond = (err, result) => {
    if (responded) {
      return;
    }
    responded = true;
    clearTimeout(deadline);
    callback(err, result);
  };
  const respondCached = (error3) => {
    if (!cached) {
      return false;
    }
    dnsCache.set(host, {
      value: cached.value,
      expires: Date.now() + (options.dnsTtl || DNS_TTL)
    });
    respond(null, formatDNSValue(cached.value, {
      servername,
      cached: true,
      error: error3
    }));
    return true;
  };
  const resolvers = [];
  const timeout = Number(options.timeout) || 0;
  if (timeout > 0) {
    deadline = setTimeout(() => {
      for (const resolver of resolvers) {
        if (typeof resolver.cancel === "function") {
          resolver.cancel();
        }
      }
      const err = new Error("DNS lookup for " + host + " timed out");
      err.code = dns.TIMEOUT;
      if (!respondCached(err)) {
        respond(err);
      }
    }, timeout);
  }
  let ipv4Addresses = [];
  let ipv6Addresses = [];
  let ipv4Error = null;
  let ipv6Error = null;
  let pending = 2;
  const onResolved = () => {
    if (--pending || responded) {
      return;
    }
    const allAddresses = ipv4Addresses.concat(ipv6Addresses);
    if (allAddresses.length) {
      const value = {
        addresses: allAddresses
      };
      dnsCache.set(host, {
        value,
        expires: Date.now() + (options.dnsTtl || DNS_TTL)
      });
      return respond(null, formatDNSValue(value, {
        servername,
        cached: false
      }));
    }
    if (ipv4Error && ipv6Error && respondCached(ipv4Error)) {
      return;
    }
    try {
      dns.lookup(host, { all: true }, (err, addresses) => {
        if (err) {
          if (respondCached(err)) {
            return;
          }
          return respond(err);
        }
        const supportedAddresses = addresses ? addresses.filter((addr) => isFamilySupported(addr.family)).map((addr) => addr.address) : [];
        if (addresses && addresses.length && !supportedAddresses.length) {
          console.warn(`Failed to resolve IPv${addresses[0].family} addresses with current network`);
        }
        if (!supportedAddresses.length && cached) {
          return respond(null, formatDNSValue(cached.value, {
            servername,
            cached: true
          }));
        }
        const value = {
          addresses: supportedAddresses.length ? supportedAddresses : [host]
        };
        dnsCache.set(host, {
          value,
          expires: Date.now() + (options.dnsTtl || DNS_TTL)
        });
        return respond(null, formatDNSValue(value, {
          servername,
          cached: false
        }));
      });
    } catch (lookupErr) {
      if (respondCached(lookupErr)) {
        return;
      }
      return respond(ipv4Error || ipv6Error || lookupErr);
    }
  };
  for (const family of [4, 6]) {
    const resolver = resolve2(family, host, options, (err, addresses) => {
      if (family === 4) {
        ipv4Error = err;
        ipv4Addresses = addresses || [];
      } else {
        ipv6Error = err;
        ipv6Addresses = addresses || [];
      }
      onResolved();
    });
    if (resolver) {
      resolvers.push(resolver);
    }
  }
};
var parseConnectionUrl = (str) => {
  str = str || "";
  const options = {};
  const url = parse(str, true);
  switch (url.protocol) {
    case "smtp:":
      options.secure = false;
      break;
    case "smtps:":
      options.secure = true;
      break;
    case "direct:":
      options.direct = true;
      break;
  }
  if (!isNaN(url.port) && Number(url.port)) {
    options.port = Number(url.port);
  }
  if (url.hostname) {
    options.host = url.hostname;
  }
  if (url.username || url.password) {
    options.auth = {
      user: url.username || "",
      pass: url.password || ""
    };
  }
  Object.keys(url.query || {}).forEach((key) => {
    let obj = options;
    let lKey = key;
    let value = url.query[key];
    if (!isNaN(value)) {
      value = Number(value);
    }
    switch (value) {
      case "true":
        value = true;
        break;
      case "false":
        value = false;
        break;
    }
    if (key.indexOf("tls.") === 0) {
      lKey = key.substr(4);
      if (!options.tls) {
        options.tls = {};
      }
      obj = options.tls;
    } else if (key.indexOf(".") >= 0) {
      return;
    }
    if (!isProtoKey(lKey) && !(lKey in obj)) {
      obj[lKey] = value;
    }
  });
  return options;
};
var _logFunc = (logger, level, defaults, data, message, ...args) => {
  const entry = Object.assign({}, defaults || {}, data || {});
  delete entry.level;
  let logLevel = level;
  if (typeof logger[logLevel] !== "function") {
    logLevel = ["info", "debug", "log", "trace", "warn", "error"].find((name2) => typeof logger[name2] === "function");
  }
  if (logLevel) {
    logger[logLevel](entry, message, ...args);
  }
};
var getLogger = (options, defaults) => {
  options = options || {};
  const response = {};
  const levels = ["trace", "debug", "info", "warn", "error", "fatal"];
  if (!options.logger) {
    levels.forEach((level) => {
      response[level] = () => false;
    });
    return response;
  }
  const logger = options.logger === true ? createDefaultLogger(levels) : options.logger;
  levels.forEach((level) => {
    response[level] = (...args) => {
      const data = typeof args[0] === "string" ? void 0 : args.shift();
      _logFunc(logger, level, defaults, data, ...args);
    };
  });
  return response;
};
var callbackPromise = (resolve3, reject) => function(...args) {
  const err = args.shift();
  if (err) {
    reject(err);
  } else {
    resolve3(...args);
  }
};
var parseDataURI = (uri) => {
  if (typeof uri !== "string") {
    return null;
  }
  if (!uri.startsWith("data:")) {
    return null;
  }
  const commaPos = uri.indexOf(",");
  if (commaPos === -1) {
    return null;
  }
  const data = uri.substring(commaPos + 1);
  const metaStr = uri.substring("data:".length, commaPos);
  let encoding;
  const metaEntries = metaStr.split(";");
  if (metaEntries.length > 0) {
    const lastEntry = metaEntries[metaEntries.length - 1].toLowerCase().trim();
    if (["base64", "utf8", "utf-8"].includes(lastEntry) && lastEntry.indexOf("=") === -1) {
      encoding = lastEntry;
      metaEntries.pop();
    }
  }
  const contentType = metaEntries.length > 0 ? metaEntries.shift() : "application/octet-stream";
  const params = {};
  for (let i = 0; i < metaEntries.length; i++) {
    const entry = metaEntries[i];
    const sepPos = entry.indexOf("=");
    if (sepPos > 0) {
      const key = entry.substring(0, sepPos).trim();
      const value = entry.substring(sepPos + 1).trim();
      if (key && !isProtoKey(key)) {
        params[key] = value;
      }
    }
  }
  let bufferData;
  try {
    if (encoding === "base64") {
      bufferData = Buffer.from(data, "base64");
    } else {
      try {
        bufferData = Buffer.from(decodeURIComponent(data));
      } catch (_decodeError) {
        bufferData = Buffer.from(data);
      }
    }
  } catch (_bufferError) {
    bufferData = Buffer.alloc(0);
  }
  return {
    data: bufferData,
    encoding: encoding || null,
    contentType: contentType || "application/octet-stream",
    params
  };
};
function resolveContent(data, key, options, callback) {
  if (!callback && typeof options === "function") {
    callback = options;
    options = false;
  }
  options = options || {};
  let promise;
  if (!callback) {
    promise = new Promise((resolve3, reject) => {
      callback = callbackPromise(resolve3, reject);
    });
  }
  resolveContentValue(data, key, options, callback);
  return promise;
}
function resolveContentValue(data, key, options, callback) {
  let content = data && data[key] && data[key].content || data[key];
  const encoding = (typeof data[key] === "object" && data[key].encoding || "utf8").toString().toLowerCase().replace(/[-_\s]/g, "");
  if (!content) {
    return callback(null, content);
  }
  if (typeof content === "object") {
    if (typeof content.pipe === "function") {
      return resolveStream(content, (err, value) => {
        if (err) {
          return callback(err);
        }
        if (data[key].content) {
          data[key].content = value;
        } else {
          data[key] = value;
        }
        callback(null, value);
      });
    } else if (/^data:/i.test(content.path || content.href)) {
      const parsedDataUri = parseDataURI(content.path || content.href);
      return callback(null, parsedDataUri && parsedDataUri.data ? parsedDataUri.data : Buffer.alloc(0));
    } else if (content.href || /^https?:\/\//i.test(content.path)) {
      const url = content.href || content.path;
      if (options.disableUrlAccess) {
        setImmediate(() => {
          const err = new Error("Url access rejected for " + url);
          err.code = EURLACCESS;
          callback(err);
        });
        return;
      }
      return resolveStream(fetch_default(url, { headers: content.httpHeaders, tls: content.tls }), callback);
    } else if (content.path) {
      if (options.disableFileAccess) {
        setImmediate(() => {
          const err = new Error("File access rejected for " + content.path);
          err.code = EFILEACCESS;
          callback(err);
        });
        return;
      }
      return resolveStream(fs2.createReadStream(content.path), callback);
    }
  }
  if (typeof data[key].content === "string" && !["utf8", "usascii", "ascii"].includes(encoding)) {
    content = Buffer.from(data[key].content, encoding);
  }
  setImmediate(() => callback(null, content));
}
var assign = function(...args) {
  const target = args.shift() || {};
  args.forEach((source) => {
    Object.keys(source || {}).forEach((key) => {
      if (isProtoKey(key)) {
        return;
      }
      if (["tls", "auth"].includes(key) && source[key] && typeof source[key] === "object") {
        target[key] = copyOwnKeys(target[key] || {}, source[key]);
      } else {
        target[key] = source[key];
      }
    });
  });
  return target;
};
var encodeXText = (str) => {
  if (!/[^\x21-\x2A\x2C-\x3C\x3E-\x7E]/.test(str)) {
    return str;
  }
  const buf = Buffer.from(str);
  let result = "";
  for (let i = 0, len = buf.length; i < len; i++) {
    const c = buf[i];
    if (c < 33 || c > 126 || c === 43 || c === 61) {
      result += "+" + (c < 16 ? "0" : "") + c.toString(16).toUpperCase();
    } else {
      result += String.fromCharCode(c);
    }
  }
  return result;
};
var streamErrors = /* @__PURE__ */ new WeakMap();
function recordStreamErrors(stream) {
  stream.on("error", (err) => {
    if (!streamErrors.has(stream)) {
      streamErrors.set(stream, err);
    }
  });
}
function destroyStream(value) {
  const stream = value;
  if (stream && typeof stream.pipe === "function" && typeof stream.destroy === "function" && !stream.destroyed) {
    stream.destroy();
  }
}
function unreadableStreamError(stream) {
  const err = streamErrors.get(stream) || stream.errored;
  if (err) {
    return err;
  }
  if (stream.readableEnded || stream.destroyed) {
    const unreadable = new Error("Content stream was already read or destroyed");
    unreadable.code = ESTREAM;
    return unreadable;
  }
  return null;
}
function resolveStream(stream, callback) {
  let responded = false;
  const respond = (err, value) => {
    if (responded) {
      return;
    }
    responded = true;
    callback(err, value);
  };
  const unreadable = unreadableStreamError(stream);
  if (unreadable) {
    stream.on("error", () => false);
    setImmediate(() => respond(unreadable));
    return;
  }
  const chunks = [];
  let chunklen = 0;
  stream.on("data", (chunk) => {
    if (typeof chunk === "string") {
      chunk = Buffer.from(chunk);
    }
    chunks.push(chunk);
    chunklen += chunk.length;
  });
  finished(stream, { writable: false }, (err) => {
    if (err) {
      return respond(err);
    }
    let value;
    try {
      value = Buffer.concat(chunks, chunklen);
    } catch (E) {
      return respond(E);
    }
    respond(null, value);
  });
}
function createDefaultLogger(levels) {
  const levelMaxLen = levels.reduce((max, level) => Math.max(max, level.length), 0);
  const levelNames = /* @__PURE__ */ new Map();
  levels.forEach((level) => {
    let levelName = level.toUpperCase();
    if (levelName.length < levelMaxLen) {
      levelName += " ".repeat(levelMaxLen - levelName.length);
    }
    levelNames.set(level, levelName);
  });
  const print = (level, entry, message, ...args) => {
    let prefix = "";
    if (entry) {
      if (entry.tnx === "server") {
        prefix = "S: ";
      } else if (entry.tnx === "client") {
        prefix = "C: ";
      }
      if (entry.sid) {
        prefix = "[" + entry.sid + "] " + prefix;
      }
      if (entry.cid) {
        prefix = "[#" + entry.cid + "] " + prefix;
      }
    }
    message = util.format(message, ...args);
    message.split(/\r?\n/).forEach((line) => {
      console.log("[%s] %s %s", (/* @__PURE__ */ new Date()).toISOString().substr(0, 19).replace(/T/, " "), levelNames.get(level), prefix + line);
    });
  };
  const logger = {};
  levels.forEach((level) => {
    logger[level] = print.bind(null, level);
  });
  return logger;
}

// node_modules/nodemailer/dist/esm/mime-funcs/mime-types.js
import path2 from "node:path";
var defaultMimeType = "application/octet-stream";
var defaultExtension = "bin";
var mimeTypes = /* @__PURE__ */ new Map([
  ["application/acad", "dwg"],
  ["application/applixware", "aw"],
  ["application/arj", "arj"],
  ["application/atom+xml", "xml"],
  ["application/atomcat+xml", "atomcat"],
  ["application/atomsvc+xml", "atomsvc"],
  ["application/base64", ["mm", "mme"]],
  ["application/binhex", "hqx"],
  ["application/binhex4", "hqx"],
  ["application/book", ["book", "boo"]],
  ["application/ccxml+xml,", "ccxml"],
  ["application/cdf", "cdf"],
  ["application/cdmi-capability", "cdmia"],
  ["application/cdmi-container", "cdmic"],
  ["application/cdmi-domain", "cdmid"],
  ["application/cdmi-object", "cdmio"],
  ["application/cdmi-queue", "cdmiq"],
  ["application/clariscad", "ccad"],
  ["application/commonground", "dp"],
  ["application/cu-seeme", "cu"],
  ["application/davmount+xml", "davmount"],
  ["application/drafting", "drw"],
  ["application/dsptype", "tsp"],
  ["application/dssc+der", "dssc"],
  ["application/dssc+xml", "xdssc"],
  ["application/dxf", "dxf"],
  ["application/ecmascript", ["js", "es"]],
  ["application/emma+xml", "emma"],
  ["application/envoy", "evy"],
  ["application/epub+zip", "epub"],
  ["application/excel", ["xls", "xl", "xla", "xlb", "xlc", "xld", "xlk", "xll", "xlm", "xlt", "xlv", "xlw"]],
  ["application/exi", "exi"],
  ["application/font-tdpfr", "pfr"],
  ["application/fractals", "fif"],
  ["application/freeloader", "frl"],
  ["application/futuresplash", "spl"],
  ["application/geo+json", "geojson"],
  ["application/gnutar", "tgz"],
  ["application/groupwise", "vew"],
  ["application/hlp", "hlp"],
  ["application/hta", "hta"],
  ["application/hyperstudio", "stk"],
  ["application/i-deas", "unv"],
  ["application/iges", ["iges", "igs"]],
  ["application/inf", "inf"],
  ["application/internet-property-stream", "acx"],
  ["application/ipfix", "ipfix"],
  ["application/java", "class"],
  ["application/java-archive", "jar"],
  ["application/java-byte-code", "class"],
  ["application/java-serialized-object", "ser"],
  ["application/java-vm", "class"],
  ["application/javascript", "js"],
  ["application/json", "json"],
  ["application/lha", "lha"],
  ["application/lzx", "lzx"],
  ["application/mac-binary", "bin"],
  ["application/mac-binhex", "hqx"],
  ["application/mac-binhex40", "hqx"],
  ["application/mac-compactpro", "cpt"],
  ["application/macbinary", "bin"],
  ["application/mads+xml", "mads"],
  ["application/marc", "mrc"],
  ["application/marcxml+xml", "mrcx"],
  ["application/mathematica", "ma"],
  ["application/mathml+xml", "mathml"],
  ["application/mbedlet", "mbd"],
  ["application/mbox", "mbox"],
  ["application/mcad", "mcd"],
  ["application/mediaservercontrol+xml", "mscml"],
  ["application/metalink4+xml", "meta4"],
  ["application/mets+xml", "mets"],
  ["application/mime", "aps"],
  ["application/mods+xml", "mods"],
  ["application/mp21", "m21"],
  ["application/mp4", "mp4"],
  ["application/mspowerpoint", ["ppt", "pot", "pps", "ppz"]],
  ["application/msword", ["doc", "dot", "w6w", "wiz", "word"]],
  ["application/mswrite", "wri"],
  ["application/mxf", "mxf"],
  ["application/netmc", "mcp"],
  ["application/octet-stream", ["*"]],
  ["application/oda", "oda"],
  ["application/oebps-package+xml", "opf"],
  ["application/ogg", "ogx"],
  ["application/olescript", "axs"],
  ["application/onenote", "onetoc"],
  ["application/patch-ops-error+xml", "xer"],
  ["application/pdf", "pdf"],
  ["application/pgp-encrypted", "asc"],
  ["application/pgp-signature", "pgp"],
  ["application/pics-rules", "prf"],
  ["application/pkcs-12", "p12"],
  ["application/pkcs-crl", "crl"],
  ["application/pkcs10", "p10"],
  ["application/pkcs7-mime", ["p7c", "p7m"]],
  ["application/pkcs7-signature", "p7s"],
  ["application/pkcs8", "p8"],
  ["application/pkix-attr-cert", "ac"],
  ["application/pkix-cert", ["cer", "crt"]],
  ["application/pkix-crl", "crl"],
  ["application/pkix-pkipath", "pkipath"],
  ["application/pkixcmp", "pki"],
  ["application/plain", "text"],
  ["application/pls+xml", "pls"],
  ["application/postscript", ["ps", "ai", "eps"]],
  ["application/powerpoint", "ppt"],
  ["application/pro_eng", ["part", "prt"]],
  ["application/prs.cww", "cww"],
  ["application/pskc+xml", "pskcxml"],
  ["application/rdf+xml", "rdf"],
  ["application/reginfo+xml", "rif"],
  ["application/relax-ng-compact-syntax", "rnc"],
  ["application/resource-lists+xml", "rl"],
  ["application/resource-lists-diff+xml", "rld"],
  ["application/ringing-tones", "rng"],
  ["application/rls-services+xml", "rs"],
  ["application/rsd+xml", "rsd"],
  ["application/rss+xml", "xml"],
  ["application/rtf", ["rtf", "rtx"]],
  ["application/sbml+xml", "sbml"],
  ["application/scvp-cv-request", "scq"],
  ["application/scvp-cv-response", "scs"],
  ["application/scvp-vp-request", "spq"],
  ["application/scvp-vp-response", "spp"],
  ["application/sdp", "sdp"],
  ["application/sea", "sea"],
  ["application/set", "set"],
  ["application/set-payment-initiation", "setpay"],
  ["application/set-registration-initiation", "setreg"],
  ["application/shf+xml", "shf"],
  ["application/sla", "stl"],
  ["application/smil", ["smi", "smil"]],
  ["application/smil+xml", "smi"],
  ["application/solids", "sol"],
  ["application/sounder", "sdr"],
  ["application/sparql-query", "rq"],
  ["application/sparql-results+xml", "srx"],
  ["application/srgs", "gram"],
  ["application/srgs+xml", "grxml"],
  ["application/sru+xml", "sru"],
  ["application/ssml+xml", "ssml"],
  ["application/step", ["step", "stp"]],
  ["application/streamingmedia", "ssm"],
  ["application/tei+xml", "tei"],
  ["application/thraud+xml", "tfi"],
  ["application/timestamped-data", "tsd"],
  ["application/toolbook", "tbk"],
  ["application/vda", "vda"],
  ["application/vnd.3gpp.pic-bw-large", "plb"],
  ["application/vnd.3gpp.pic-bw-small", "psb"],
  ["application/vnd.3gpp.pic-bw-var", "pvb"],
  ["application/vnd.3gpp2.tcap", "tcap"],
  ["application/vnd.3m.post-it-notes", "pwn"],
  ["application/vnd.accpac.simply.aso", "aso"],
  ["application/vnd.accpac.simply.imp", "imp"],
  ["application/vnd.acucobol", "acu"],
  ["application/vnd.acucorp", "atc"],
  ["application/vnd.adobe.air-application-installer-package+zip", "air"],
  ["application/vnd.adobe.fxp", "fxp"],
  ["application/vnd.adobe.xdp+xml", "xdp"],
  ["application/vnd.adobe.xfdf", "xfdf"],
  ["application/vnd.ahead.space", "ahead"],
  ["application/vnd.airzip.filesecure.azf", "azf"],
  ["application/vnd.airzip.filesecure.azs", "azs"],
  ["application/vnd.amazon.ebook", "azw"],
  ["application/vnd.americandynamics.acc", "acc"],
  ["application/vnd.amiga.ami", "ami"],
  ["application/vnd.android.package-archive", "apk"],
  ["application/vnd.anser-web-certificate-issue-initiation", "cii"],
  ["application/vnd.anser-web-funds-transfer-initiation", "fti"],
  ["application/vnd.antix.game-component", "atx"],
  ["application/vnd.apple.installer+xml", "mpkg"],
  ["application/vnd.apple.mpegurl", "m3u8"],
  ["application/vnd.aristanetworks.swi", "swi"],
  ["application/vnd.audiograph", "aep"],
  ["application/vnd.blueice.multipass", "mpm"],
  ["application/vnd.bmi", "bmi"],
  ["application/vnd.businessobjects", "rep"],
  ["application/vnd.chemdraw+xml", "cdxml"],
  ["application/vnd.chipnuts.karaoke-mmd", "mmd"],
  ["application/vnd.cinderella", "cdy"],
  ["application/vnd.claymore", "cla"],
  ["application/vnd.cloanto.rp9", "rp9"],
  ["application/vnd.clonk.c4group", "c4g"],
  ["application/vnd.cluetrust.cartomobile-config", "c11amc"],
  ["application/vnd.cluetrust.cartomobile-config-pkg", "c11amz"],
  ["application/vnd.commonspace", "csp"],
  ["application/vnd.contact.cmsg", "cdbcmsg"],
  ["application/vnd.cosmocaller", "cmc"],
  ["application/vnd.crick.clicker", "clkx"],
  ["application/vnd.crick.clicker.keyboard", "clkk"],
  ["application/vnd.crick.clicker.palette", "clkp"],
  ["application/vnd.crick.clicker.template", "clkt"],
  ["application/vnd.crick.clicker.wordbank", "clkw"],
  ["application/vnd.criticaltools.wbs+xml", "wbs"],
  ["application/vnd.ctc-posml", "pml"],
  ["application/vnd.cups-ppd", "ppd"],
  ["application/vnd.curl.car", "car"],
  ["application/vnd.curl.pcurl", "pcurl"],
  ["application/vnd.data-vision.rdz", "rdz"],
  ["application/vnd.denovo.fcselayout-link", "fe_launch"],
  ["application/vnd.dna", "dna"],
  ["application/vnd.dolby.mlp", "mlp"],
  ["application/vnd.dpgraph", "dpg"],
  ["application/vnd.dreamfactory", "dfac"],
  ["application/vnd.dvb.ait", "ait"],
  ["application/vnd.dvb.service", "svc"],
  ["application/vnd.dynageo", "geo"],
  ["application/vnd.ecowin.chart", "mag"],
  ["application/vnd.enliven", "nml"],
  ["application/vnd.epson.esf", "esf"],
  ["application/vnd.epson.msf", "msf"],
  ["application/vnd.epson.quickanime", "qam"],
  ["application/vnd.epson.salt", "slt"],
  ["application/vnd.epson.ssf", "ssf"],
  ["application/vnd.eszigno3+xml", "es3"],
  ["application/vnd.ezpix-album", "ez2"],
  ["application/vnd.ezpix-package", "ez3"],
  ["application/vnd.fdf", "fdf"],
  ["application/vnd.fdsn.seed", "seed"],
  ["application/vnd.flographit", "gph"],
  ["application/vnd.fluxtime.clip", "ftc"],
  ["application/vnd.framemaker", "fm"],
  ["application/vnd.frogans.fnc", "fnc"],
  ["application/vnd.frogans.ltf", "ltf"],
  ["application/vnd.fsc.weblaunch", "fsc"],
  ["application/vnd.fujitsu.oasys", "oas"],
  ["application/vnd.fujitsu.oasys2", "oa2"],
  ["application/vnd.fujitsu.oasys3", "oa3"],
  ["application/vnd.fujitsu.oasysgp", "fg5"],
  ["application/vnd.fujitsu.oasysprs", "bh2"],
  ["application/vnd.fujixerox.ddd", "ddd"],
  ["application/vnd.fujixerox.docuworks", "xdw"],
  ["application/vnd.fujixerox.docuworks.binder", "xbd"],
  ["application/vnd.fuzzysheet", "fzs"],
  ["application/vnd.genomatix.tuxedo", "txd"],
  ["application/vnd.geogebra.file", "ggb"],
  ["application/vnd.geogebra.tool", "ggt"],
  ["application/vnd.geometry-explorer", "gex"],
  ["application/vnd.geonext", "gxt"],
  ["application/vnd.geoplan", "g2w"],
  ["application/vnd.geospace", "g3w"],
  ["application/vnd.gmx", "gmx"],
  ["application/vnd.google-earth.kml+xml", "kml"],
  ["application/vnd.google-earth.kmz", "kmz"],
  ["application/vnd.grafeq", "gqf"],
  ["application/vnd.groove-account", "gac"],
  ["application/vnd.groove-help", "ghf"],
  ["application/vnd.groove-identity-message", "gim"],
  ["application/vnd.groove-injector", "grv"],
  ["application/vnd.groove-tool-message", "gtm"],
  ["application/vnd.groove-tool-template", "tpl"],
  ["application/vnd.groove-vcard", "vcg"],
  ["application/vnd.hal+xml", "hal"],
  ["application/vnd.handheld-entertainment+xml", "zmm"],
  ["application/vnd.hbci", "hbci"],
  ["application/vnd.hhe.lesson-player", "les"],
  ["application/vnd.hp-hpgl", ["hgl", "hpg", "hpgl"]],
  ["application/vnd.hp-hpid", "hpid"],
  ["application/vnd.hp-hps", "hps"],
  ["application/vnd.hp-jlyt", "jlt"],
  ["application/vnd.hp-pcl", "pcl"],
  ["application/vnd.hp-pclxl", "pclxl"],
  ["application/vnd.hydrostatix.sof-data", "sfd-hdstx"],
  ["application/vnd.hzn-3d-crossword", "x3d"],
  ["application/vnd.ibm.minipay", "mpy"],
  ["application/vnd.ibm.modcap", "afp"],
  ["application/vnd.ibm.rights-management", "irm"],
  ["application/vnd.ibm.secure-container", "sc"],
  ["application/vnd.iccprofile", "icc"],
  ["application/vnd.igloader", "igl"],
  ["application/vnd.immervision-ivp", "ivp"],
  ["application/vnd.immervision-ivu", "ivu"],
  ["application/vnd.insors.igm", "igm"],
  ["application/vnd.intercon.formnet", "xpw"],
  ["application/vnd.intergeo", "i2g"],
  ["application/vnd.intu.qbo", "qbo"],
  ["application/vnd.intu.qfx", "qfx"],
  ["application/vnd.ipunplugged.rcprofile", "rcprofile"],
  ["application/vnd.irepository.package+xml", "irp"],
  ["application/vnd.is-xpr", "xpr"],
  ["application/vnd.isac.fcs", "fcs"],
  ["application/vnd.jam", "jam"],
  ["application/vnd.jcp.javame.midlet-rms", "rms"],
  ["application/vnd.jisp", "jisp"],
  ["application/vnd.joost.joda-archive", "joda"],
  ["application/vnd.kahootz", "ktz"],
  ["application/vnd.kde.karbon", "karbon"],
  ["application/vnd.kde.kchart", "chrt"],
  ["application/vnd.kde.kformula", "kfo"],
  ["application/vnd.kde.kivio", "flw"],
  ["application/vnd.kde.kontour", "kon"],
  ["application/vnd.kde.kpresenter", "kpr"],
  ["application/vnd.kde.kspread", "ksp"],
  ["application/vnd.kde.kword", "kwd"],
  ["application/vnd.kenameaapp", "htke"],
  ["application/vnd.kidspiration", "kia"],
  ["application/vnd.kinar", "kne"],
  ["application/vnd.koan", "skp"],
  ["application/vnd.kodak-descriptor", "sse"],
  ["application/vnd.las.las+xml", "lasxml"],
  ["application/vnd.llamagraphics.life-balance.desktop", "lbd"],
  ["application/vnd.llamagraphics.life-balance.exchange+xml", "lbe"],
  ["application/vnd.lotus-1-2-3", "123"],
  ["application/vnd.lotus-approach", "apr"],
  ["application/vnd.lotus-freelance", "pre"],
  ["application/vnd.lotus-notes", "nsf"],
  ["application/vnd.lotus-organizer", "org"],
  ["application/vnd.lotus-screencam", "scm"],
  ["application/vnd.lotus-wordpro", "lwp"],
  ["application/vnd.macports.portpkg", "portpkg"],
  ["application/vnd.mcd", "mcd"],
  ["application/vnd.medcalcdata", "mc1"],
  ["application/vnd.mediastation.cdkey", "cdkey"],
  ["application/vnd.mfer", "mwf"],
  ["application/vnd.mfmp", "mfm"],
  ["application/vnd.micrografx.flo", "flo"],
  ["application/vnd.micrografx.igx", "igx"],
  ["application/vnd.mif", "mif"],
  ["application/vnd.mobius.daf", "daf"],
  ["application/vnd.mobius.dis", "dis"],
  ["application/vnd.mobius.mbk", "mbk"],
  ["application/vnd.mobius.mqy", "mqy"],
  ["application/vnd.mobius.msl", "msl"],
  ["application/vnd.mobius.plc", "plc"],
  ["application/vnd.mobius.txf", "txf"],
  ["application/vnd.mophun.application", "mpn"],
  ["application/vnd.mophun.certificate", "mpc"],
  ["application/vnd.mozilla.xul+xml", "xul"],
  ["application/vnd.ms-artgalry", "cil"],
  ["application/vnd.ms-cab-compressed", "cab"],
  ["application/vnd.ms-excel", ["xls", "xla", "xlc", "xlm", "xlt", "xlw", "xlb", "xll"]],
  ["application/vnd.ms-excel.addin.macroenabled.12", "xlam"],
  ["application/vnd.ms-excel.sheet.binary.macroenabled.12", "xlsb"],
  ["application/vnd.ms-excel.sheet.macroenabled.12", "xlsm"],
  ["application/vnd.ms-excel.template.macroenabled.12", "xltm"],
  ["application/vnd.ms-fontobject", "eot"],
  ["application/vnd.ms-htmlhelp", "chm"],
  ["application/vnd.ms-ims", "ims"],
  ["application/vnd.ms-lrm", "lrm"],
  ["application/vnd.ms-officetheme", "thmx"],
  ["application/vnd.ms-outlook", "msg"],
  ["application/vnd.ms-pki.certstore", "sst"],
  ["application/vnd.ms-pki.pko", "pko"],
  ["application/vnd.ms-pki.seccat", "cat"],
  ["application/vnd.ms-pki.stl", "stl"],
  ["application/vnd.ms-pkicertstore", "sst"],
  ["application/vnd.ms-pkiseccat", "cat"],
  ["application/vnd.ms-pkistl", "stl"],
  ["application/vnd.ms-powerpoint", ["ppt", "pot", "pps", "ppa", "pwz"]],
  ["application/vnd.ms-powerpoint.addin.macroenabled.12", "ppam"],
  ["application/vnd.ms-powerpoint.presentation.macroenabled.12", "pptm"],
  ["application/vnd.ms-powerpoint.slide.macroenabled.12", "sldm"],
  ["application/vnd.ms-powerpoint.slideshow.macroenabled.12", "ppsm"],
  ["application/vnd.ms-powerpoint.template.macroenabled.12", "potm"],
  ["application/vnd.ms-project", "mpp"],
  ["application/vnd.ms-word.document.macroenabled.12", "docm"],
  ["application/vnd.ms-word.template.macroenabled.12", "dotm"],
  ["application/vnd.ms-works", ["wks", "wcm", "wdb", "wps"]],
  ["application/vnd.ms-wpl", "wpl"],
  ["application/vnd.ms-xpsdocument", "xps"],
  ["application/vnd.mseq", "mseq"],
  ["application/vnd.musician", "mus"],
  ["application/vnd.muvee.style", "msty"],
  ["application/vnd.neurolanguage.nlu", "nlu"],
  ["application/vnd.noblenet-directory", "nnd"],
  ["application/vnd.noblenet-sealer", "nns"],
  ["application/vnd.noblenet-web", "nnw"],
  ["application/vnd.nokia.configuration-message", "ncm"],
  ["application/vnd.nokia.n-gage.data", "ngdat"],
  ["application/vnd.nokia.n-gage.symbian.install", "n-gage"],
  ["application/vnd.nokia.radio-preset", "rpst"],
  ["application/vnd.nokia.radio-presets", "rpss"],
  ["application/vnd.nokia.ringing-tone", "rng"],
  ["application/vnd.novadigm.edm", "edm"],
  ["application/vnd.novadigm.edx", "edx"],
  ["application/vnd.novadigm.ext", "ext"],
  ["application/vnd.oasis.opendocument.chart", "odc"],
  ["application/vnd.oasis.opendocument.chart-template", "otc"],
  ["application/vnd.oasis.opendocument.database", "odb"],
  ["application/vnd.oasis.opendocument.formula", "odf"],
  ["application/vnd.oasis.opendocument.formula-template", "odft"],
  ["application/vnd.oasis.opendocument.graphics", "odg"],
  ["application/vnd.oasis.opendocument.graphics-template", "otg"],
  ["application/vnd.oasis.opendocument.image", "odi"],
  ["application/vnd.oasis.opendocument.image-template", "oti"],
  ["application/vnd.oasis.opendocument.presentation", "odp"],
  ["application/vnd.oasis.opendocument.presentation-template", "otp"],
  ["application/vnd.oasis.opendocument.spreadsheet", "ods"],
  ["application/vnd.oasis.opendocument.spreadsheet-template", "ots"],
  ["application/vnd.oasis.opendocument.text", "odt"],
  ["application/vnd.oasis.opendocument.text-master", "odm"],
  ["application/vnd.oasis.opendocument.text-template", "ott"],
  ["application/vnd.oasis.opendocument.text-web", "oth"],
  ["application/vnd.olpc-sugar", "xo"],
  ["application/vnd.oma.dd2+xml", "dd2"],
  ["application/vnd.openofficeorg.extension", "oxt"],
  ["application/vnd.openxmlformats-officedocument.presentationml.presentation", "pptx"],
  ["application/vnd.openxmlformats-officedocument.presentationml.slide", "sldx"],
  ["application/vnd.openxmlformats-officedocument.presentationml.slideshow", "ppsx"],
  ["application/vnd.openxmlformats-officedocument.presentationml.template", "potx"],
  ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx"],
  ["application/vnd.openxmlformats-officedocument.spreadsheetml.template", "xltx"],
  ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx"],
  ["application/vnd.openxmlformats-officedocument.wordprocessingml.template", "dotx"],
  ["application/vnd.osgeo.mapguide.package", "mgp"],
  ["application/vnd.osgi.dp", "dp"],
  ["application/vnd.palm", "pdb"],
  ["application/vnd.pawaafile", "paw"],
  ["application/vnd.pg.format", "str"],
  ["application/vnd.pg.osasli", "ei6"],
  ["application/vnd.picsel", "efif"],
  ["application/vnd.pmi.widget", "wg"],
  ["application/vnd.pocketlearn", "plf"],
  ["application/vnd.powerbuilder6", "pbd"],
  ["application/vnd.previewsystems.box", "box"],
  ["application/vnd.proteus.magazine", "mgz"],
  ["application/vnd.publishare-delta-tree", "qps"],
  ["application/vnd.pvi.ptid1", "ptid"],
  ["application/vnd.quark.quarkxpress", "qxd"],
  ["application/vnd.realvnc.bed", "bed"],
  ["application/vnd.recordare.musicxml", "mxl"],
  ["application/vnd.recordare.musicxml+xml", "musicxml"],
  ["application/vnd.rig.cryptonote", "cryptonote"],
  ["application/vnd.rim.cod", "cod"],
  ["application/vnd.rn-realmedia", "rm"],
  ["application/vnd.rn-realplayer", "rnx"],
  ["application/vnd.route66.link66+xml", "link66"],
  ["application/vnd.sailingtracker.track", "st"],
  ["application/vnd.seemail", "see"],
  ["application/vnd.sema", "sema"],
  ["application/vnd.semd", "semd"],
  ["application/vnd.semf", "semf"],
  ["application/vnd.shana.informed.formdata", "ifm"],
  ["application/vnd.shana.informed.formtemplate", "itp"],
  ["application/vnd.shana.informed.interchange", "iif"],
  ["application/vnd.shana.informed.package", "ipk"],
  ["application/vnd.simtech-mindmapper", "twd"],
  ["application/vnd.smaf", "mmf"],
  ["application/vnd.smart.teacher", "teacher"],
  ["application/vnd.solent.sdkm+xml", "sdkm"],
  ["application/vnd.spotfire.dxp", "dxp"],
  ["application/vnd.spotfire.sfs", "sfs"],
  ["application/vnd.stardivision.calc", "sdc"],
  ["application/vnd.stardivision.draw", "sda"],
  ["application/vnd.stardivision.impress", "sdd"],
  ["application/vnd.stardivision.math", "smf"],
  ["application/vnd.stardivision.writer", "sdw"],
  ["application/vnd.stardivision.writer-global", "sgl"],
  ["application/vnd.stepmania.stepchart", "sm"],
  ["application/vnd.sun.xml.calc", "sxc"],
  ["application/vnd.sun.xml.calc.template", "stc"],
  ["application/vnd.sun.xml.draw", "sxd"],
  ["application/vnd.sun.xml.draw.template", "std"],
  ["application/vnd.sun.xml.impress", "sxi"],
  ["application/vnd.sun.xml.impress.template", "sti"],
  ["application/vnd.sun.xml.math", "sxm"],
  ["application/vnd.sun.xml.writer", "sxw"],
  ["application/vnd.sun.xml.writer.global", "sxg"],
  ["application/vnd.sun.xml.writer.template", "stw"],
  ["application/vnd.sus-calendar", "sus"],
  ["application/vnd.svd", "svd"],
  ["application/vnd.symbian.install", "sis"],
  ["application/vnd.syncml+xml", "xsm"],
  ["application/vnd.syncml.dm+wbxml", "bdm"],
  ["application/vnd.syncml.dm+xml", "xdm"],
  ["application/vnd.tao.intent-module-archive", "tao"],
  ["application/vnd.tmobile-livetv", "tmo"],
  ["application/vnd.trid.tpt", "tpt"],
  ["application/vnd.triscape.mxs", "mxs"],
  ["application/vnd.trueapp", "tra"],
  ["application/vnd.ufdl", "ufd"],
  ["application/vnd.uiq.theme", "utz"],
  ["application/vnd.umajin", "umj"],
  ["application/vnd.unity", "unityweb"],
  ["application/vnd.uoml+xml", "uoml"],
  ["application/vnd.vcx", "vcx"],
  ["application/vnd.visio", "vsd"],
  ["application/vnd.visionary", "vis"],
  ["application/vnd.vsf", "vsf"],
  ["application/vnd.wap.wbxml", "wbxml"],
  ["application/vnd.wap.wmlc", "wmlc"],
  ["application/vnd.wap.wmlscriptc", "wmlsc"],
  ["application/vnd.webturbo", "wtb"],
  ["application/vnd.wolfram.player", "nbp"],
  ["application/vnd.wordperfect", "wpd"],
  ["application/vnd.wqd", "wqd"],
  ["application/vnd.wt.stf", "stf"],
  ["application/vnd.xara", ["web", "xar"]],
  ["application/vnd.xfdl", "xfdl"],
  ["application/vnd.yamaha.hv-dic", "hvd"],
  ["application/vnd.yamaha.hv-script", "hvs"],
  ["application/vnd.yamaha.hv-voice", "hvp"],
  ["application/vnd.yamaha.openscoreformat", "osf"],
  ["application/vnd.yamaha.openscoreformat.osfpvg+xml", "osfpvg"],
  ["application/vnd.yamaha.smaf-audio", "saf"],
  ["application/vnd.yamaha.smaf-phrase", "spf"],
  ["application/vnd.yellowriver-custom-menu", "cmp"],
  ["application/vnd.zul", "zir"],
  ["application/vnd.zzazz.deck+xml", "zaz"],
  ["application/vocaltec-media-desc", "vmd"],
  ["application/vocaltec-media-file", "vmf"],
  ["application/voicexml+xml", "vxml"],
  ["application/widget", "wgt"],
  ["application/winhlp", "hlp"],
  ["application/wordperfect", ["wp", "wp5", "wp6", "wpd"]],
  ["application/wordperfect6.0", ["w60", "wp5"]],
  ["application/wordperfect6.1", "w61"],
  ["application/wsdl+xml", "wsdl"],
  ["application/wspolicy+xml", "wspolicy"],
  ["application/x-123", "wk1"],
  ["application/x-7z-compressed", "7z"],
  ["application/x-abiword", "abw"],
  ["application/x-ace-compressed", "ace"],
  ["application/x-aim", "aim"],
  ["application/x-authorware-bin", "aab"],
  ["application/x-authorware-map", "aam"],
  ["application/x-authorware-seg", "aas"],
  ["application/x-bcpio", "bcpio"],
  ["application/x-binary", "bin"],
  ["application/x-binhex40", "hqx"],
  ["application/x-bittorrent", "torrent"],
  ["application/x-bsh", ["bsh", "sh", "shar"]],
  ["application/x-bytecode.elisp", "elc"],
  ["application/x-bytecode.python", "pyc"],
  ["application/x-bzip", "bz"],
  ["application/x-bzip2", ["boz", "bz2"]],
  ["application/x-cdf", "cdf"],
  ["application/x-cdlink", "vcd"],
  ["application/x-chat", ["cha", "chat"]],
  ["application/x-chess-pgn", "pgn"],
  ["application/x-cmu-raster", "ras"],
  ["application/x-cocoa", "cco"],
  ["application/x-compactpro", "cpt"],
  ["application/x-compress", "z"],
  ["application/x-compressed", ["tgz", "gz", "z", "zip"]],
  ["application/x-conference", "nsc"],
  ["application/x-cpio", "cpio"],
  ["application/x-cpt", "cpt"],
  ["application/x-csh", "csh"],
  ["application/x-debian-package", "deb"],
  ["application/x-deepv", "deepv"],
  ["application/x-director", ["dir", "dcr", "dxr"]],
  ["application/x-doom", "wad"],
  ["application/x-dtbncx+xml", "ncx"],
  ["application/x-dtbook+xml", "dtb"],
  ["application/x-dtbresource+xml", "res"],
  ["application/x-dvi", "dvi"],
  ["application/x-elc", "elc"],
  ["application/x-envoy", ["env", "evy"]],
  ["application/x-esrehber", "es"],
  ["application/x-excel", ["xls", "xla", "xlb", "xlc", "xld", "xlk", "xll", "xlm", "xlt", "xlv", "xlw"]],
  ["application/x-font-bdf", "bdf"],
  ["application/x-font-ghostscript", "gsf"],
  ["application/x-font-linux-psf", "psf"],
  ["application/x-font-otf", "otf"],
  ["application/x-font-pcf", "pcf"],
  ["application/x-font-snf", "snf"],
  ["application/x-font-ttf", "ttf"],
  ["application/x-font-type1", "pfa"],
  ["application/x-font-woff", "woff"],
  ["application/x-frame", "mif"],
  ["application/x-freelance", "pre"],
  ["application/x-futuresplash", "spl"],
  ["application/x-gnumeric", "gnumeric"],
  ["application/x-gsp", "gsp"],
  ["application/x-gss", "gss"],
  ["application/x-gtar", "gtar"],
  ["application/x-gzip", ["gz", "gzip"]],
  ["application/x-hdf", "hdf"],
  ["application/x-helpfile", ["help", "hlp"]],
  ["application/x-httpd-imap", "imap"],
  ["application/x-ima", "ima"],
  ["application/x-internet-signup", ["ins", "isp"]],
  ["application/x-internett-signup", "ins"],
  ["application/x-inventor", "iv"],
  ["application/x-ip2", "ip"],
  ["application/x-iphone", "iii"],
  ["application/x-java-class", "class"],
  ["application/x-java-commerce", "jcm"],
  ["application/x-java-jnlp-file", "jnlp"],
  ["application/x-javascript", "js"],
  ["application/x-koan", ["skd", "skm", "skp", "skt"]],
  ["application/x-ksh", "ksh"],
  ["application/x-latex", ["latex", "ltx"]],
  ["application/x-lha", "lha"],
  ["application/x-lisp", "lsp"],
  ["application/x-livescreen", "ivy"],
  ["application/x-lotus", "wq1"],
  ["application/x-lotusscreencam", "scm"],
  ["application/x-lzh", "lzh"],
  ["application/x-lzx", "lzx"],
  ["application/x-mac-binhex40", "hqx"],
  ["application/x-macbinary", "bin"],
  ["application/x-magic-cap-package-1.0", "mc$"],
  ["application/x-mathcad", "mcd"],
  ["application/x-meme", "mm"],
  ["application/x-midi", ["mid", "midi"]],
  ["application/x-mif", "mif"],
  ["application/x-mix-transfer", "nix"],
  ["application/x-mobipocket-ebook", "prc"],
  ["application/x-mplayer2", "asx"],
  ["application/x-ms-application", "application"],
  ["application/x-ms-wmd", "wmd"],
  ["application/x-ms-wmz", "wmz"],
  ["application/x-ms-xbap", "xbap"],
  ["application/x-msaccess", "mdb"],
  ["application/x-msbinder", "obd"],
  ["application/x-mscardfile", "crd"],
  ["application/x-msclip", "clp"],
  ["application/x-msdownload", ["exe", "dll"]],
  ["application/x-msexcel", ["xls", "xla", "xlw"]],
  ["application/x-msmediaview", ["mvb", "m13", "m14"]],
  ["application/x-msmetafile", "wmf"],
  ["application/x-msmoney", "mny"],
  ["application/x-mspowerpoint", "ppt"],
  ["application/x-mspublisher", "pub"],
  ["application/x-msschedule", "scd"],
  ["application/x-msterminal", "trm"],
  ["application/x-mswrite", "wri"],
  ["application/x-navi-animation", "ani"],
  ["application/x-navidoc", "nvd"],
  ["application/x-navimap", "map"],
  ["application/x-navistyle", "stl"],
  ["application/x-netcdf", ["cdf", "nc"]],
  ["application/x-newton-compatible-pkg", "pkg"],
  ["application/x-nokia-9000-communicator-add-on-software", "aos"],
  ["application/x-omc", "omc"],
  ["application/x-omcdatamaker", "omcd"],
  ["application/x-omcregerator", "omcr"],
  ["application/x-pagemaker", ["pm4", "pm5"]],
  ["application/x-pcl", "pcl"],
  ["application/x-perfmon", ["pma", "pmc", "pml", "pmr", "pmw"]],
  ["application/x-pixclscript", "plx"],
  ["application/x-pkcs10", "p10"],
  ["application/x-pkcs12", ["p12", "pfx"]],
  ["application/x-pkcs7-certificates", ["p7b", "spc"]],
  ["application/x-pkcs7-certreqresp", "p7r"],
  ["application/x-pkcs7-mime", ["p7m", "p7c"]],
  ["application/x-pkcs7-signature", ["p7s", "p7a"]],
  ["application/x-pointplus", "css"],
  ["application/x-portable-anymap", "pnm"],
  ["application/x-project", ["mpc", "mpt", "mpv", "mpx"]],
  ["application/x-qpro", "wb1"],
  ["application/x-rar-compressed", "rar"],
  ["application/x-rtf", "rtf"],
  ["application/x-sdp", "sdp"],
  ["application/x-sea", "sea"],
  ["application/x-seelogo", "sl"],
  ["application/x-sh", "sh"],
  ["application/x-shar", ["shar", "sh"]],
  ["application/x-shockwave-flash", "swf"],
  ["application/x-silverlight-app", "xap"],
  ["application/x-sit", "sit"],
  ["application/x-sprite", ["spr", "sprite"]],
  ["application/x-stuffit", "sit"],
  ["application/x-stuffitx", "sitx"],
  ["application/x-sv4cpio", "sv4cpio"],
  ["application/x-sv4crc", "sv4crc"],
  ["application/x-tar", "tar"],
  ["application/x-tbook", ["sbk", "tbk"]],
  ["application/x-tcl", "tcl"],
  ["application/x-tex", "tex"],
  ["application/x-tex-tfm", "tfm"],
  ["application/x-texinfo", ["texi", "texinfo"]],
  ["application/x-troff", ["roff", "t", "tr"]],
  ["application/x-troff-man", "man"],
  ["application/x-troff-me", "me"],
  ["application/x-troff-ms", "ms"],
  ["application/x-troff-msvideo", "avi"],
  ["application/x-ustar", "ustar"],
  ["application/x-visio", ["vsd", "vst", "vsw"]],
  ["application/x-vnd.audioexplosion.mzz", "mzz"],
  ["application/x-vnd.ls-xpix", "xpix"],
  ["application/x-vrml", "vrml"],
  ["application/x-wais-source", ["src", "wsrc"]],
  ["application/x-winhelp", "hlp"],
  ["application/x-wintalk", "wtk"],
  ["application/x-world", ["wrl", "svr"]],
  ["application/x-wpwin", "wpd"],
  ["application/x-wri", "wri"],
  ["application/x-x509-ca-cert", ["cer", "crt", "der"]],
  ["application/x-x509-user-cert", "crt"],
  ["application/x-xfig", "fig"],
  ["application/x-xpinstall", "xpi"],
  ["application/x-zip-compressed", "zip"],
  ["application/xcap-diff+xml", "xdf"],
  ["application/xenc+xml", "xenc"],
  ["application/xhtml+xml", "xhtml"],
  ["application/xml", "xml"],
  ["application/xml-dtd", "dtd"],
  ["application/xop+xml", "xop"],
  ["application/xslt+xml", "xslt"],
  ["application/xspf+xml", "xspf"],
  ["application/xv+xml", "mxml"],
  ["application/yang", "yang"],
  ["application/yin+xml", "yin"],
  ["application/ynd.ms-pkipko", "pko"],
  ["application/zip", "zip"],
  ["audio/adpcm", "adp"],
  ["audio/aiff", ["aiff", "aif", "aifc"]],
  ["audio/basic", ["snd", "au"]],
  ["audio/it", "it"],
  ["audio/make", ["funk", "my", "pfunk"]],
  ["audio/make.my.funk", "pfunk"],
  ["audio/mid", ["mid", "rmi"]],
  ["audio/midi", ["midi", "kar", "mid"]],
  ["audio/mod", "mod"],
  ["audio/mp4", "mp4a"],
  ["audio/mpeg", ["mpga", "mp3", "m2a", "mp2", "mpa", "mpg"]],
  ["audio/mpeg3", "mp3"],
  ["audio/nspaudio", ["la", "lma"]],
  ["audio/ogg", "oga"],
  ["audio/s3m", "s3m"],
  ["audio/tsp-audio", "tsi"],
  ["audio/tsplayer", "tsp"],
  ["audio/vnd.dece.audio", "uva"],
  ["audio/vnd.digital-winds", "eol"],
  ["audio/vnd.dra", "dra"],
  ["audio/vnd.dts", "dts"],
  ["audio/vnd.dts.hd", "dtshd"],
  ["audio/vnd.lucent.voice", "lvp"],
  ["audio/vnd.ms-playready.media.pya", "pya"],
  ["audio/vnd.nuera.ecelp4800", "ecelp4800"],
  ["audio/vnd.nuera.ecelp7470", "ecelp7470"],
  ["audio/vnd.nuera.ecelp9600", "ecelp9600"],
  ["audio/vnd.qcelp", "qcp"],
  ["audio/vnd.rip", "rip"],
  ["audio/voc", "voc"],
  ["audio/voxware", "vox"],
  ["audio/wav", "wav"],
  ["audio/webm", "weba"],
  ["audio/x-aac", "aac"],
  ["audio/x-adpcm", "snd"],
  ["audio/x-aiff", ["aiff", "aif", "aifc"]],
  ["audio/x-au", "au"],
  ["audio/x-gsm", ["gsd", "gsm"]],
  ["audio/x-jam", "jam"],
  ["audio/x-liveaudio", "lam"],
  ["audio/x-mid", ["mid", "midi"]],
  ["audio/x-midi", ["midi", "mid"]],
  ["audio/x-mod", "mod"],
  ["audio/x-mpeg", "mp2"],
  ["audio/x-mpeg-3", "mp3"],
  ["audio/x-mpegurl", "m3u"],
  ["audio/x-mpequrl", "m3u"],
  ["audio/x-ms-wax", "wax"],
  ["audio/x-ms-wma", "wma"],
  ["audio/x-nspaudio", ["la", "lma"]],
  ["audio/x-pn-realaudio", ["ra", "ram", "rm", "rmm", "rmp"]],
  ["audio/x-pn-realaudio-plugin", ["ra", "rmp", "rpm"]],
  ["audio/x-psid", "sid"],
  ["audio/x-realaudio", "ra"],
  ["audio/x-twinvq", "vqf"],
  ["audio/x-twinvq-plugin", ["vqe", "vql"]],
  ["audio/x-vnd.audioexplosion.mjuicemediafile", "mjf"],
  ["audio/x-voc", "voc"],
  ["audio/x-wav", "wav"],
  ["audio/xm", "xm"],
  ["chemical/x-cdx", "cdx"],
  ["chemical/x-cif", "cif"],
  ["chemical/x-cmdf", "cmdf"],
  ["chemical/x-cml", "cml"],
  ["chemical/x-csml", "csml"],
  ["chemical/x-pdb", ["pdb", "xyz"]],
  ["chemical/x-xyz", "xyz"],
  ["drawing/x-dwf", "dwf"],
  ["i-world/i-vrml", "ivr"],
  ["image/bmp", ["bmp", "bm"]],
  ["image/cgm", "cgm"],
  ["image/cis-cod", "cod"],
  ["image/cmu-raster", ["ras", "rast"]],
  ["image/fif", "fif"],
  ["image/florian", ["flo", "turbot"]],
  ["image/g3fax", "g3"],
  ["image/gif", "gif"],
  ["image/ief", ["ief", "iefs"]],
  ["image/jpeg", ["jpeg", "jpe", "jpg", "jfif", "jfif-tbnl"]],
  ["image/jutvision", "jut"],
  ["image/ktx", "ktx"],
  ["image/naplps", ["nap", "naplps"]],
  ["image/pict", ["pic", "pict"]],
  ["image/pipeg", "jfif"],
  ["image/pjpeg", ["jfif", "jpe", "jpeg", "jpg"]],
  ["image/png", ["png", "x-png"]],
  ["image/prs.btif", "btif"],
  ["image/svg+xml", "svg"],
  ["image/tiff", ["tif", "tiff"]],
  ["image/vasa", "mcf"],
  ["image/vnd.adobe.photoshop", "psd"],
  ["image/vnd.dece.graphic", "uvi"],
  ["image/vnd.djvu", "djvu"],
  ["image/vnd.dvb.subtitle", "sub"],
  ["image/vnd.dwg", ["dwg", "dxf", "svf"]],
  ["image/vnd.dxf", "dxf"],
  ["image/vnd.fastbidsheet", "fbs"],
  ["image/vnd.fpx", "fpx"],
  ["image/vnd.fst", "fst"],
  ["image/vnd.fujixerox.edmics-mmr", "mmr"],
  ["image/vnd.fujixerox.edmics-rlc", "rlc"],
  ["image/vnd.ms-modi", "mdi"],
  ["image/vnd.net-fpx", ["fpx", "npx"]],
  ["image/vnd.rn-realflash", "rf"],
  ["image/vnd.rn-realpix", "rp"],
  ["image/vnd.wap.wbmp", "wbmp"],
  ["image/vnd.xiff", "xif"],
  ["image/webp", "webp"],
  ["image/x-cmu-raster", "ras"],
  ["image/x-cmx", "cmx"],
  ["image/x-dwg", ["dwg", "dxf", "svf"]],
  ["image/x-freehand", "fh"],
  ["image/x-icon", "ico"],
  ["image/x-jg", "art"],
  ["image/x-jps", "jps"],
  ["image/x-niff", ["niff", "nif"]],
  ["image/x-pcx", "pcx"],
  ["image/x-pict", ["pct", "pic"]],
  ["image/x-portable-anymap", "pnm"],
  ["image/x-portable-bitmap", "pbm"],
  ["image/x-portable-graymap", "pgm"],
  ["image/x-portable-greymap", "pgm"],
  ["image/x-portable-pixmap", "ppm"],
  ["image/x-quicktime", ["qif", "qti", "qtif"]],
  ["image/x-rgb", "rgb"],
  ["image/x-tiff", ["tif", "tiff"]],
  ["image/x-windows-bmp", "bmp"],
  ["image/x-xbitmap", "xbm"],
  ["image/x-xbm", "xbm"],
  ["image/x-xpixmap", ["xpm", "pm"]],
  ["image/x-xwd", "xwd"],
  ["image/x-xwindowdump", "xwd"],
  ["image/xbm", "xbm"],
  ["image/xpm", "xpm"],
  ["message/rfc822", ["eml", "mht", "mhtml", "nws", "mime"]],
  ["model/iges", ["iges", "igs"]],
  ["model/mesh", "msh"],
  ["model/vnd.collada+xml", "dae"],
  ["model/vnd.dwf", "dwf"],
  ["model/vnd.gdl", "gdl"],
  ["model/vnd.gtw", "gtw"],
  ["model/vnd.mts", "mts"],
  ["model/vnd.vtu", "vtu"],
  ["model/vrml", ["vrml", "wrl", "wrz"]],
  ["model/x-pov", "pov"],
  ["multipart/x-gzip", "gzip"],
  ["multipart/x-ustar", "ustar"],
  ["multipart/x-zip", "zip"],
  ["music/crescendo", ["mid", "midi"]],
  ["music/x-karaoke", "kar"],
  ["paleovu/x-pv", "pvu"],
  ["text/asp", "asp"],
  ["text/calendar", "ics"],
  ["text/css", "css"],
  ["text/csv", "csv"],
  ["text/ecmascript", "js"],
  ["text/h323", "323"],
  ["text/html", ["html", "htm", "stm", "acgi", "htmls", "htx", "shtml"]],
  ["text/iuls", "uls"],
  ["text/javascript", "js"],
  ["text/mcf", "mcf"],
  ["text/n3", "n3"],
  ["text/pascal", "pas"],
  [
    "text/plain",
    [
      "txt",
      "bas",
      "c",
      "h",
      "c++",
      "cc",
      "com",
      "conf",
      "cxx",
      "def",
      "f",
      "f90",
      "for",
      "g",
      "hh",
      "idc",
      "jav",
      "java",
      "list",
      "log",
      "lst",
      "m",
      "mar",
      "pl",
      "sdml",
      "text"
    ]
  ],
  ["text/plain-bas", "par"],
  ["text/prs.lines.tag", "dsc"],
  ["text/richtext", ["rtx", "rt", "rtf"]],
  ["text/scriplet", "wsc"],
  ["text/scriptlet", "sct"],
  ["text/sgml", ["sgm", "sgml"]],
  ["text/tab-separated-values", "tsv"],
  ["text/troff", "t"],
  ["text/turtle", "ttl"],
  ["text/uri-list", ["uni", "unis", "uri", "uris"]],
  ["text/vnd.abc", "abc"],
  ["text/vnd.curl", "curl"],
  ["text/vnd.curl.dcurl", "dcurl"],
  ["text/vnd.curl.mcurl", "mcurl"],
  ["text/vnd.curl.scurl", "scurl"],
  ["text/vnd.fly", "fly"],
  ["text/vnd.fmi.flexstor", "flx"],
  ["text/vnd.graphviz", "gv"],
  ["text/vnd.in3d.3dml", "3dml"],
  ["text/vnd.in3d.spot", "spot"],
  ["text/vnd.rn-realtext", "rt"],
  ["text/vnd.sun.j2me.app-descriptor", "jad"],
  ["text/vnd.wap.wml", "wml"],
  ["text/vnd.wap.wmlscript", "wmls"],
  ["text/webviewhtml", "htt"],
  ["text/x-asm", ["asm", "s"]],
  ["text/x-audiosoft-intra", "aip"],
  ["text/x-c", ["c", "cc", "cpp"]],
  ["text/x-component", "htc"],
  ["text/x-fortran", ["for", "f", "f77", "f90"]],
  ["text/x-h", ["h", "hh"]],
  ["text/x-java-source", ["java", "jav"]],
  ["text/x-java-source,java", "java"],
  ["text/x-la-asf", "lsx"],
  ["text/x-m", "m"],
  ["text/x-pascal", "p"],
  ["text/x-script", "hlb"],
  ["text/x-script.csh", "csh"],
  ["text/x-script.elisp", "el"],
  ["text/x-script.guile", "scm"],
  ["text/x-script.ksh", "ksh"],
  ["text/x-script.lisp", "lsp"],
  ["text/x-script.perl", "pl"],
  ["text/x-script.perl-module", "pm"],
  ["text/x-script.phyton", "py"],
  ["text/x-script.rexx", "rexx"],
  ["text/x-script.scheme", "scm"],
  ["text/x-script.sh", "sh"],
  ["text/x-script.tcl", "tcl"],
  ["text/x-script.tcsh", "tcsh"],
  ["text/x-script.zsh", "zsh"],
  ["text/x-server-parsed-html", ["shtml", "ssi"]],
  ["text/x-setext", "etx"],
  ["text/x-sgml", ["sgm", "sgml"]],
  ["text/x-speech", ["spc", "talk"]],
  ["text/x-uil", "uil"],
  ["text/x-uuencode", ["uu", "uue"]],
  ["text/x-vcalendar", "vcs"],
  ["text/x-vcard", "vcf"],
  ["text/xml", "xml"],
  ["video/3gpp", "3gp"],
  ["video/3gpp2", "3g2"],
  ["video/animaflex", "afl"],
  ["video/avi", "avi"],
  ["video/avs-video", "avs"],
  ["video/dl", "dl"],
  ["video/fli", "fli"],
  ["video/gl", "gl"],
  ["video/h261", "h261"],
  ["video/h263", "h263"],
  ["video/h264", "h264"],
  ["video/jpeg", "jpgv"],
  ["video/jpm", "jpm"],
  ["video/mj2", "mj2"],
  ["video/mp4", "mp4"],
  ["video/mpeg", ["mpeg", "mp2", "mpa", "mpe", "mpg", "mpv2", "m1v", "m2v", "mp3"]],
  ["video/msvideo", "avi"],
  ["video/ogg", "ogv"],
  ["video/quicktime", ["mov", "qt", "moov"]],
  ["video/vdo", "vdo"],
  ["video/vivo", ["viv", "vivo"]],
  ["video/vnd.dece.hd", "uvh"],
  ["video/vnd.dece.mobile", "uvm"],
  ["video/vnd.dece.pd", "uvp"],
  ["video/vnd.dece.sd", "uvs"],
  ["video/vnd.dece.video", "uvv"],
  ["video/vnd.fvt", "fvt"],
  ["video/vnd.mpegurl", "mxu"],
  ["video/vnd.ms-playready.media.pyv", "pyv"],
  ["video/vnd.rn-realvideo", "rv"],
  ["video/vnd.uvvu.mp4", "uvu"],
  ["video/vnd.vivo", ["viv", "vivo"]],
  ["video/vosaic", "vos"],
  ["video/webm", "webm"],
  ["video/x-amt-demorun", "xdr"],
  ["video/x-amt-showrun", "xsr"],
  ["video/x-atomic3d-feature", "fmf"],
  ["video/x-dl", "dl"],
  ["video/x-dv", ["dif", "dv"]],
  ["video/x-f4v", "f4v"],
  ["video/x-fli", "fli"],
  ["video/x-flv", "flv"],
  ["video/x-gl", "gl"],
  ["video/x-isvideo", "isu"],
  ["video/x-la-asf", ["lsf", "lsx"]],
  ["video/x-m4v", "m4v"],
  ["video/x-motion-jpeg", "mjpg"],
  ["video/x-mpeg", ["mp3", "mp2"]],
  ["video/x-mpeq2a", "mp2"],
  ["video/x-ms-asf", ["asf", "asr", "asx"]],
  ["video/x-ms-asf-plugin", "asx"],
  ["video/x-ms-wm", "wm"],
  ["video/x-ms-wmv", "wmv"],
  ["video/x-ms-wmx", "wmx"],
  ["video/x-ms-wvx", "wvx"],
  ["video/x-msvideo", "avi"],
  ["video/x-qtc", "qtc"],
  ["video/x-scm", "scm"],
  ["video/x-sgi-movie", ["movie", "mv"]],
  ["windows/metafile", "wmf"],
  ["www/mime", "mime"],
  ["x-conference/x-cooltalk", "ice"],
  ["x-music/x-midi", ["mid", "midi"]],
  ["x-world/x-3dmf", ["3dm", "3dmf", "qd3", "qd3d"]],
  ["x-world/x-svr", "svr"],
  ["x-world/x-vrml", ["flr", "vrml", "wrl", "wrz", "xaf", "xof"]],
  ["x-world/x-vrt", "vrt"],
  ["xgl/drawing", "xgz"],
  ["xgl/movie", "xmz"]
]);
var extensions = /* @__PURE__ */ new Map([
  ["123", "application/vnd.lotus-1-2-3"],
  ["323", "text/h323"],
  ["*", "application/octet-stream"],
  ["3dm", "x-world/x-3dmf"],
  ["3dmf", "x-world/x-3dmf"],
  ["3dml", "text/vnd.in3d.3dml"],
  ["3g2", "video/3gpp2"],
  ["3gp", "video/3gpp"],
  ["7z", "application/x-7z-compressed"],
  ["a", "application/octet-stream"],
  ["aab", "application/x-authorware-bin"],
  ["aac", "audio/x-aac"],
  ["aam", "application/x-authorware-map"],
  ["aas", "application/x-authorware-seg"],
  ["abc", "text/vnd.abc"],
  ["abw", "application/x-abiword"],
  ["ac", "application/pkix-attr-cert"],
  ["acc", "application/vnd.americandynamics.acc"],
  ["ace", "application/x-ace-compressed"],
  ["acgi", "text/html"],
  ["acu", "application/vnd.acucobol"],
  ["acx", "application/internet-property-stream"],
  ["adp", "audio/adpcm"],
  ["aep", "application/vnd.audiograph"],
  ["afl", "video/animaflex"],
  ["afp", "application/vnd.ibm.modcap"],
  ["ahead", "application/vnd.ahead.space"],
  ["ai", "application/postscript"],
  ["aif", ["audio/aiff", "audio/x-aiff"]],
  ["aifc", ["audio/aiff", "audio/x-aiff"]],
  ["aiff", ["audio/aiff", "audio/x-aiff"]],
  ["aim", "application/x-aim"],
  ["aip", "text/x-audiosoft-intra"],
  ["air", "application/vnd.adobe.air-application-installer-package+zip"],
  ["ait", "application/vnd.dvb.ait"],
  ["ami", "application/vnd.amiga.ami"],
  ["ani", "application/x-navi-animation"],
  ["aos", "application/x-nokia-9000-communicator-add-on-software"],
  ["apk", "application/vnd.android.package-archive"],
  ["application", "application/x-ms-application"],
  ["apr", "application/vnd.lotus-approach"],
  ["aps", "application/mime"],
  ["arc", "application/octet-stream"],
  ["arj", ["application/arj", "application/octet-stream"]],
  ["art", "image/x-jg"],
  ["asf", "video/x-ms-asf"],
  ["asm", "text/x-asm"],
  ["aso", "application/vnd.accpac.simply.aso"],
  ["asp", "text/asp"],
  ["asr", "video/x-ms-asf"],
  ["asx", ["video/x-ms-asf", "application/x-mplayer2", "video/x-ms-asf-plugin"]],
  ["atc", "application/vnd.acucorp"],
  ["atomcat", "application/atomcat+xml"],
  ["atomsvc", "application/atomsvc+xml"],
  ["atx", "application/vnd.antix.game-component"],
  ["au", ["audio/basic", "audio/x-au"]],
  ["avi", ["video/avi", "video/msvideo", "application/x-troff-msvideo", "video/x-msvideo"]],
  ["avs", "video/avs-video"],
  ["aw", "application/applixware"],
  ["axs", "application/olescript"],
  ["azf", "application/vnd.airzip.filesecure.azf"],
  ["azs", "application/vnd.airzip.filesecure.azs"],
  ["azw", "application/vnd.amazon.ebook"],
  ["bas", "text/plain"],
  ["bcpio", "application/x-bcpio"],
  ["bdf", "application/x-font-bdf"],
  ["bdm", "application/vnd.syncml.dm+wbxml"],
  ["bed", "application/vnd.realvnc.bed"],
  ["bh2", "application/vnd.fujitsu.oasysprs"],
  ["bin", ["application/octet-stream", "application/mac-binary", "application/macbinary", "application/x-macbinary", "application/x-binary"]],
  ["bm", "image/bmp"],
  ["bmi", "application/vnd.bmi"],
  ["bmp", ["image/bmp", "image/x-windows-bmp"]],
  ["boo", "application/book"],
  ["book", "application/book"],
  ["box", "application/vnd.previewsystems.box"],
  ["boz", "application/x-bzip2"],
  ["bsh", "application/x-bsh"],
  ["btif", "image/prs.btif"],
  ["bz", "application/x-bzip"],
  ["bz2", "application/x-bzip2"],
  ["c", ["text/plain", "text/x-c"]],
  ["c++", "text/plain"],
  ["c11amc", "application/vnd.cluetrust.cartomobile-config"],
  ["c11amz", "application/vnd.cluetrust.cartomobile-config-pkg"],
  ["c4g", "application/vnd.clonk.c4group"],
  ["cab", "application/vnd.ms-cab-compressed"],
  ["car", "application/vnd.curl.car"],
  ["cat", ["application/vnd.ms-pkiseccat", "application/vnd.ms-pki.seccat"]],
  ["cc", ["text/plain", "text/x-c"]],
  ["ccad", "application/clariscad"],
  ["cco", "application/x-cocoa"],
  ["ccxml", "application/ccxml+xml,"],
  ["cdbcmsg", "application/vnd.contact.cmsg"],
  ["cdf", ["application/cdf", "application/x-cdf", "application/x-netcdf"]],
  ["cdkey", "application/vnd.mediastation.cdkey"],
  ["cdmia", "application/cdmi-capability"],
  ["cdmic", "application/cdmi-container"],
  ["cdmid", "application/cdmi-domain"],
  ["cdmio", "application/cdmi-object"],
  ["cdmiq", "application/cdmi-queue"],
  ["cdx", "chemical/x-cdx"],
  ["cdxml", "application/vnd.chemdraw+xml"],
  ["cdy", "application/vnd.cinderella"],
  ["cer", ["application/pkix-cert", "application/x-x509-ca-cert"]],
  ["cgm", "image/cgm"],
  ["cha", "application/x-chat"],
  ["chat", "application/x-chat"],
  ["chm", "application/vnd.ms-htmlhelp"],
  ["chrt", "application/vnd.kde.kchart"],
  ["cif", "chemical/x-cif"],
  ["cii", "application/vnd.anser-web-certificate-issue-initiation"],
  ["cil", "application/vnd.ms-artgalry"],
  ["cla", "application/vnd.claymore"],
  ["class", ["application/octet-stream", "application/java", "application/java-byte-code", "application/java-vm", "application/x-java-class"]],
  ["clkk", "application/vnd.crick.clicker.keyboard"],
  ["clkp", "application/vnd.crick.clicker.palette"],
  ["clkt", "application/vnd.crick.clicker.template"],
  ["clkw", "application/vnd.crick.clicker.wordbank"],
  ["clkx", "application/vnd.crick.clicker"],
  ["clp", "application/x-msclip"],
  ["cmc", "application/vnd.cosmocaller"],
  ["cmdf", "chemical/x-cmdf"],
  ["cml", "chemical/x-cml"],
  ["cmp", "application/vnd.yellowriver-custom-menu"],
  ["cmx", "image/x-cmx"],
  ["cod", ["image/cis-cod", "application/vnd.rim.cod"]],
  ["com", ["application/octet-stream", "text/plain"]],
  ["conf", "text/plain"],
  ["cpio", "application/x-cpio"],
  ["cpp", "text/x-c"],
  ["cpt", ["application/mac-compactpro", "application/x-compactpro", "application/x-cpt"]],
  ["crd", "application/x-mscardfile"],
  ["crl", ["application/pkix-crl", "application/pkcs-crl"]],
  ["crt", ["application/pkix-cert", "application/x-x509-user-cert", "application/x-x509-ca-cert"]],
  ["cryptonote", "application/vnd.rig.cryptonote"],
  ["csh", ["text/x-script.csh", "application/x-csh"]],
  ["csml", "chemical/x-csml"],
  ["csp", "application/vnd.commonspace"],
  ["css", ["text/css", "application/x-pointplus"]],
  ["csv", "text/csv"],
  ["cu", "application/cu-seeme"],
  ["curl", "text/vnd.curl"],
  ["cww", "application/prs.cww"],
  ["cxx", "text/plain"],
  ["dae", "model/vnd.collada+xml"],
  ["daf", "application/vnd.mobius.daf"],
  ["davmount", "application/davmount+xml"],
  ["dcr", "application/x-director"],
  ["dcurl", "text/vnd.curl.dcurl"],
  ["dd2", "application/vnd.oma.dd2+xml"],
  ["ddd", "application/vnd.fujixerox.ddd"],
  ["deb", "application/x-debian-package"],
  ["deepv", "application/x-deepv"],
  ["def", "text/plain"],
  ["der", "application/x-x509-ca-cert"],
  ["dfac", "application/vnd.dreamfactory"],
  ["dif", "video/x-dv"],
  ["dir", "application/x-director"],
  ["dis", "application/vnd.mobius.dis"],
  ["djvu", "image/vnd.djvu"],
  ["dl", ["video/dl", "video/x-dl"]],
  ["dll", "application/x-msdownload"],
  ["dms", "application/octet-stream"],
  ["dna", "application/vnd.dna"],
  ["doc", "application/msword"],
  ["docm", "application/vnd.ms-word.document.macroenabled.12"],
  ["docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  ["dot", "application/msword"],
  ["dotm", "application/vnd.ms-word.template.macroenabled.12"],
  ["dotx", "application/vnd.openxmlformats-officedocument.wordprocessingml.template"],
  ["dp", ["application/commonground", "application/vnd.osgi.dp"]],
  ["dpg", "application/vnd.dpgraph"],
  ["dra", "audio/vnd.dra"],
  ["drw", "application/drafting"],
  ["dsc", "text/prs.lines.tag"],
  ["dssc", "application/dssc+der"],
  ["dtb", "application/x-dtbook+xml"],
  ["dtd", "application/xml-dtd"],
  ["dts", "audio/vnd.dts"],
  ["dtshd", "audio/vnd.dts.hd"],
  ["dump", "application/octet-stream"],
  ["dv", "video/x-dv"],
  ["dvi", "application/x-dvi"],
  ["dwf", ["model/vnd.dwf", "drawing/x-dwf"]],
  ["dwg", ["application/acad", "image/vnd.dwg", "image/x-dwg"]],
  ["dxf", ["application/dxf", "image/vnd.dwg", "image/vnd.dxf", "image/x-dwg"]],
  ["dxp", "application/vnd.spotfire.dxp"],
  ["dxr", "application/x-director"],
  ["ecelp4800", "audio/vnd.nuera.ecelp4800"],
  ["ecelp7470", "audio/vnd.nuera.ecelp7470"],
  ["ecelp9600", "audio/vnd.nuera.ecelp9600"],
  ["edm", "application/vnd.novadigm.edm"],
  ["edx", "application/vnd.novadigm.edx"],
  ["efif", "application/vnd.picsel"],
  ["ei6", "application/vnd.pg.osasli"],
  ["el", "text/x-script.elisp"],
  ["elc", ["application/x-elc", "application/x-bytecode.elisp"]],
  ["eml", "message/rfc822"],
  ["emma", "application/emma+xml"],
  ["env", "application/x-envoy"],
  ["eol", "audio/vnd.digital-winds"],
  ["eot", "application/vnd.ms-fontobject"],
  ["eps", "application/postscript"],
  ["epub", "application/epub+zip"],
  ["es", ["application/ecmascript", "application/x-esrehber"]],
  ["es3", "application/vnd.eszigno3+xml"],
  ["esf", "application/vnd.epson.esf"],
  ["etx", "text/x-setext"],
  ["evy", ["application/envoy", "application/x-envoy"]],
  ["exe", ["application/octet-stream", "application/x-msdownload"]],
  ["exi", "application/exi"],
  ["ext", "application/vnd.novadigm.ext"],
  ["ez2", "application/vnd.ezpix-album"],
  ["ez3", "application/vnd.ezpix-package"],
  ["f", ["text/plain", "text/x-fortran"]],
  ["f4v", "video/x-f4v"],
  ["f77", "text/x-fortran"],
  ["f90", ["text/plain", "text/x-fortran"]],
  ["fbs", "image/vnd.fastbidsheet"],
  ["fcs", "application/vnd.isac.fcs"],
  ["fdf", "application/vnd.fdf"],
  ["fe_launch", "application/vnd.denovo.fcselayout-link"],
  ["fg5", "application/vnd.fujitsu.oasysgp"],
  ["fh", "image/x-freehand"],
  ["fif", ["application/fractals", "image/fif"]],
  ["fig", "application/x-xfig"],
  ["fli", ["video/fli", "video/x-fli"]],
  ["flo", ["image/florian", "application/vnd.micrografx.flo"]],
  ["flr", "x-world/x-vrml"],
  ["flv", "video/x-flv"],
  ["flw", "application/vnd.kde.kivio"],
  ["flx", "text/vnd.fmi.flexstor"],
  ["fly", "text/vnd.fly"],
  ["fm", "application/vnd.framemaker"],
  ["fmf", "video/x-atomic3d-feature"],
  ["fnc", "application/vnd.frogans.fnc"],
  ["for", ["text/plain", "text/x-fortran"]],
  ["fpx", ["image/vnd.fpx", "image/vnd.net-fpx"]],
  ["frl", "application/freeloader"],
  ["fsc", "application/vnd.fsc.weblaunch"],
  ["fst", "image/vnd.fst"],
  ["ftc", "application/vnd.fluxtime.clip"],
  ["fti", "application/vnd.anser-web-funds-transfer-initiation"],
  ["funk", "audio/make"],
  ["fvt", "video/vnd.fvt"],
  ["fxp", "application/vnd.adobe.fxp"],
  ["fzs", "application/vnd.fuzzysheet"],
  ["g", "text/plain"],
  ["g2w", "application/vnd.geoplan"],
  ["g3", "image/g3fax"],
  ["g3w", "application/vnd.geospace"],
  ["gac", "application/vnd.groove-account"],
  ["gdl", "model/vnd.gdl"],
  ["geo", "application/vnd.dynageo"],
  ["geojson", "application/geo+json"],
  ["gex", "application/vnd.geometry-explorer"],
  ["ggb", "application/vnd.geogebra.file"],
  ["ggt", "application/vnd.geogebra.tool"],
  ["ghf", "application/vnd.groove-help"],
  ["gif", "image/gif"],
  ["gim", "application/vnd.groove-identity-message"],
  ["gl", ["video/gl", "video/x-gl"]],
  ["gmx", "application/vnd.gmx"],
  ["gnumeric", "application/x-gnumeric"],
  ["gph", "application/vnd.flographit"],
  ["gqf", "application/vnd.grafeq"],
  ["gram", "application/srgs"],
  ["grv", "application/vnd.groove-injector"],
  ["grxml", "application/srgs+xml"],
  ["gsd", "audio/x-gsm"],
  ["gsf", "application/x-font-ghostscript"],
  ["gsm", "audio/x-gsm"],
  ["gsp", "application/x-gsp"],
  ["gss", "application/x-gss"],
  ["gtar", "application/x-gtar"],
  ["gtm", "application/vnd.groove-tool-message"],
  ["gtw", "model/vnd.gtw"],
  ["gv", "text/vnd.graphviz"],
  ["gxt", "application/vnd.geonext"],
  ["gz", ["application/x-gzip", "application/x-compressed"]],
  ["gzip", ["multipart/x-gzip", "application/x-gzip"]],
  ["h", ["text/plain", "text/x-h"]],
  ["h261", "video/h261"],
  ["h263", "video/h263"],
  ["h264", "video/h264"],
  ["hal", "application/vnd.hal+xml"],
  ["hbci", "application/vnd.hbci"],
  ["hdf", "application/x-hdf"],
  ["help", "application/x-helpfile"],
  ["hgl", "application/vnd.hp-hpgl"],
  ["hh", ["text/plain", "text/x-h"]],
  ["hlb", "text/x-script"],
  ["hlp", ["application/winhlp", "application/hlp", "application/x-helpfile", "application/x-winhelp"]],
  ["hpg", "application/vnd.hp-hpgl"],
  ["hpgl", "application/vnd.hp-hpgl"],
  ["hpid", "application/vnd.hp-hpid"],
  ["hps", "application/vnd.hp-hps"],
  [
    "hqx",
    [
      "application/mac-binhex40",
      "application/binhex",
      "application/binhex4",
      "application/mac-binhex",
      "application/x-binhex40",
      "application/x-mac-binhex40"
    ]
  ],
  ["hta", "application/hta"],
  ["htc", "text/x-component"],
  ["htke", "application/vnd.kenameaapp"],
  ["htm", "text/html"],
  ["html", "text/html"],
  ["htmls", "text/html"],
  ["htt", "text/webviewhtml"],
  ["htx", "text/html"],
  ["hvd", "application/vnd.yamaha.hv-dic"],
  ["hvp", "application/vnd.yamaha.hv-voice"],
  ["hvs", "application/vnd.yamaha.hv-script"],
  ["i2g", "application/vnd.intergeo"],
  ["icc", "application/vnd.iccprofile"],
  ["ice", "x-conference/x-cooltalk"],
  ["ico", "image/x-icon"],
  ["ics", "text/calendar"],
  ["idc", "text/plain"],
  ["ief", "image/ief"],
  ["iefs", "image/ief"],
  ["ifm", "application/vnd.shana.informed.formdata"],
  ["iges", ["application/iges", "model/iges"]],
  ["igl", "application/vnd.igloader"],
  ["igm", "application/vnd.insors.igm"],
  ["igs", ["application/iges", "model/iges"]],
  ["igx", "application/vnd.micrografx.igx"],
  ["iif", "application/vnd.shana.informed.interchange"],
  ["iii", "application/x-iphone"],
  ["ima", "application/x-ima"],
  ["imap", "application/x-httpd-imap"],
  ["imp", "application/vnd.accpac.simply.imp"],
  ["ims", "application/vnd.ms-ims"],
  ["inf", "application/inf"],
  ["ins", ["application/x-internet-signup", "application/x-internett-signup"]],
  ["ip", "application/x-ip2"],
  ["ipfix", "application/ipfix"],
  ["ipk", "application/vnd.shana.informed.package"],
  ["irm", "application/vnd.ibm.rights-management"],
  ["irp", "application/vnd.irepository.package+xml"],
  ["isp", "application/x-internet-signup"],
  ["isu", "video/x-isvideo"],
  ["it", "audio/it"],
  ["itp", "application/vnd.shana.informed.formtemplate"],
  ["iv", "application/x-inventor"],
  ["ivp", "application/vnd.immervision-ivp"],
  ["ivr", "i-world/i-vrml"],
  ["ivu", "application/vnd.immervision-ivu"],
  ["ivy", "application/x-livescreen"],
  ["jad", "text/vnd.sun.j2me.app-descriptor"],
  ["jam", ["application/vnd.jam", "audio/x-jam"]],
  ["jar", "application/java-archive"],
  ["jav", ["text/plain", "text/x-java-source"]],
  ["java", ["text/plain", "text/x-java-source,java", "text/x-java-source"]],
  ["jcm", "application/x-java-commerce"],
  ["jfif", ["image/pipeg", "image/jpeg", "image/pjpeg"]],
  ["jfif-tbnl", "image/jpeg"],
  ["jisp", "application/vnd.jisp"],
  ["jlt", "application/vnd.hp-jlyt"],
  ["jnlp", "application/x-java-jnlp-file"],
  ["joda", "application/vnd.joost.joda-archive"],
  ["jpe", ["image/jpeg", "image/pjpeg"]],
  ["jpeg", ["image/jpeg", "image/pjpeg"]],
  ["jpg", ["image/jpeg", "image/pjpeg"]],
  ["jpgv", "video/jpeg"],
  ["jpm", "video/jpm"],
  ["jps", "image/x-jps"],
  ["js", ["application/javascript", "application/ecmascript", "text/javascript", "text/ecmascript", "application/x-javascript"]],
  ["json", "application/json"],
  ["jut", "image/jutvision"],
  ["kar", ["audio/midi", "music/x-karaoke"]],
  ["karbon", "application/vnd.kde.karbon"],
  ["kfo", "application/vnd.kde.kformula"],
  ["kia", "application/vnd.kidspiration"],
  ["kml", "application/vnd.google-earth.kml+xml"],
  ["kmz", "application/vnd.google-earth.kmz"],
  ["kne", "application/vnd.kinar"],
  ["kon", "application/vnd.kde.kontour"],
  ["kpr", "application/vnd.kde.kpresenter"],
  ["ksh", ["application/x-ksh", "text/x-script.ksh"]],
  ["ksp", "application/vnd.kde.kspread"],
  ["ktx", "image/ktx"],
  ["ktz", "application/vnd.kahootz"],
  ["kwd", "application/vnd.kde.kword"],
  ["la", ["audio/nspaudio", "audio/x-nspaudio"]],
  ["lam", "audio/x-liveaudio"],
  ["lasxml", "application/vnd.las.las+xml"],
  ["latex", "application/x-latex"],
  ["lbd", "application/vnd.llamagraphics.life-balance.desktop"],
  ["lbe", "application/vnd.llamagraphics.life-balance.exchange+xml"],
  ["les", "application/vnd.hhe.lesson-player"],
  ["lha", ["application/octet-stream", "application/lha", "application/x-lha"]],
  ["lhx", "application/octet-stream"],
  ["link66", "application/vnd.route66.link66+xml"],
  ["list", "text/plain"],
  ["lma", ["audio/nspaudio", "audio/x-nspaudio"]],
  ["log", "text/plain"],
  ["lrm", "application/vnd.ms-lrm"],
  ["lsf", "video/x-la-asf"],
  ["lsp", ["application/x-lisp", "text/x-script.lisp"]],
  ["lst", "text/plain"],
  ["lsx", ["video/x-la-asf", "text/x-la-asf"]],
  ["ltf", "application/vnd.frogans.ltf"],
  ["ltx", "application/x-latex"],
  ["lvp", "audio/vnd.lucent.voice"],
  ["lwp", "application/vnd.lotus-wordpro"],
  ["lzh", ["application/octet-stream", "application/x-lzh"]],
  ["lzx", ["application/lzx", "application/octet-stream", "application/x-lzx"]],
  ["m", ["text/plain", "text/x-m"]],
  ["m13", "application/x-msmediaview"],
  ["m14", "application/x-msmediaview"],
  ["m1v", "video/mpeg"],
  ["m21", "application/mp21"],
  ["m2a", "audio/mpeg"],
  ["m2v", "video/mpeg"],
  ["m3u", ["audio/x-mpegurl", "audio/x-mpequrl"]],
  ["m3u8", "application/vnd.apple.mpegurl"],
  ["m4v", "video/x-m4v"],
  ["ma", "application/mathematica"],
  ["mads", "application/mads+xml"],
  ["mag", "application/vnd.ecowin.chart"],
  ["man", "application/x-troff-man"],
  ["map", "application/x-navimap"],
  ["mar", "text/plain"],
  ["mathml", "application/mathml+xml"],
  ["mbd", "application/mbedlet"],
  ["mbk", "application/vnd.mobius.mbk"],
  ["mbox", "application/mbox"],
  ["mc$", "application/x-magic-cap-package-1.0"],
  ["mc1", "application/vnd.medcalcdata"],
  ["mcd", ["application/mcad", "application/vnd.mcd", "application/x-mathcad"]],
  ["mcf", ["image/vasa", "text/mcf"]],
  ["mcp", "application/netmc"],
  ["mcurl", "text/vnd.curl.mcurl"],
  ["mdb", "application/x-msaccess"],
  ["mdi", "image/vnd.ms-modi"],
  ["me", "application/x-troff-me"],
  ["meta4", "application/metalink4+xml"],
  ["mets", "application/mets+xml"],
  ["mfm", "application/vnd.mfmp"],
  ["mgp", "application/vnd.osgeo.mapguide.package"],
  ["mgz", "application/vnd.proteus.magazine"],
  ["mht", "message/rfc822"],
  ["mhtml", "message/rfc822"],
  ["mid", ["audio/mid", "audio/midi", "music/crescendo", "x-music/x-midi", "audio/x-midi", "application/x-midi", "audio/x-mid"]],
  ["midi", ["audio/midi", "music/crescendo", "x-music/x-midi", "audio/x-midi", "application/x-midi", "audio/x-mid"]],
  ["mif", ["application/vnd.mif", "application/x-mif", "application/x-frame"]],
  ["mime", ["message/rfc822", "www/mime"]],
  ["mj2", "video/mj2"],
  ["mjf", "audio/x-vnd.audioexplosion.mjuicemediafile"],
  ["mjpg", "video/x-motion-jpeg"],
  ["mlp", "application/vnd.dolby.mlp"],
  ["mm", ["application/base64", "application/x-meme"]],
  ["mmd", "application/vnd.chipnuts.karaoke-mmd"],
  ["mme", "application/base64"],
  ["mmf", "application/vnd.smaf"],
  ["mmr", "image/vnd.fujixerox.edmics-mmr"],
  ["mny", "application/x-msmoney"],
  ["mod", ["audio/mod", "audio/x-mod"]],
  ["mods", "application/mods+xml"],
  ["moov", "video/quicktime"],
  ["mov", "video/quicktime"],
  ["movie", "video/x-sgi-movie"],
  ["mp2", ["video/mpeg", "audio/mpeg", "video/x-mpeg", "audio/x-mpeg", "video/x-mpeq2a"]],
  ["mp3", ["audio/mpeg", "audio/mpeg3", "video/mpeg", "audio/x-mpeg-3", "video/x-mpeg"]],
  ["mp4", ["video/mp4", "application/mp4"]],
  ["mp4a", "audio/mp4"],
  ["mpa", ["video/mpeg", "audio/mpeg"]],
  ["mpc", ["application/vnd.mophun.certificate", "application/x-project"]],
  ["mpe", "video/mpeg"],
  ["mpeg", "video/mpeg"],
  ["mpg", ["video/mpeg", "audio/mpeg"]],
  ["mpga", "audio/mpeg"],
  ["mpkg", "application/vnd.apple.installer+xml"],
  ["mpm", "application/vnd.blueice.multipass"],
  ["mpn", "application/vnd.mophun.application"],
  ["mpp", "application/vnd.ms-project"],
  ["mpt", "application/x-project"],
  ["mpv", "application/x-project"],
  ["mpv2", "video/mpeg"],
  ["mpx", "application/x-project"],
  ["mpy", "application/vnd.ibm.minipay"],
  ["mqy", "application/vnd.mobius.mqy"],
  ["mrc", "application/marc"],
  ["mrcx", "application/marcxml+xml"],
  ["ms", "application/x-troff-ms"],
  ["mscml", "application/mediaservercontrol+xml"],
  ["mseq", "application/vnd.mseq"],
  ["msf", "application/vnd.epson.msf"],
  ["msg", "application/vnd.ms-outlook"],
  ["msh", "model/mesh"],
  ["msl", "application/vnd.mobius.msl"],
  ["msty", "application/vnd.muvee.style"],
  ["mts", "model/vnd.mts"],
  ["mus", "application/vnd.musician"],
  ["musicxml", "application/vnd.recordare.musicxml+xml"],
  ["mv", "video/x-sgi-movie"],
  ["mvb", "application/x-msmediaview"],
  ["mwf", "application/vnd.mfer"],
  ["mxf", "application/mxf"],
  ["mxl", "application/vnd.recordare.musicxml"],
  ["mxml", "application/xv+xml"],
  ["mxs", "application/vnd.triscape.mxs"],
  ["mxu", "video/vnd.mpegurl"],
  ["my", "audio/make"],
  ["mzz", "application/x-vnd.audioexplosion.mzz"],
  ["n-gage", "application/vnd.nokia.n-gage.symbian.install"],
  ["n3", "text/n3"],
  ["nap", "image/naplps"],
  ["naplps", "image/naplps"],
  ["nbp", "application/vnd.wolfram.player"],
  ["nc", "application/x-netcdf"],
  ["ncm", "application/vnd.nokia.configuration-message"],
  ["ncx", "application/x-dtbncx+xml"],
  ["ngdat", "application/vnd.nokia.n-gage.data"],
  ["nif", "image/x-niff"],
  ["niff", "image/x-niff"],
  ["nix", "application/x-mix-transfer"],
  ["nlu", "application/vnd.neurolanguage.nlu"],
  ["nml", "application/vnd.enliven"],
  ["nnd", "application/vnd.noblenet-directory"],
  ["nns", "application/vnd.noblenet-sealer"],
  ["nnw", "application/vnd.noblenet-web"],
  ["npx", "image/vnd.net-fpx"],
  ["nsc", "application/x-conference"],
  ["nsf", "application/vnd.lotus-notes"],
  ["nvd", "application/x-navidoc"],
  ["nws", "message/rfc822"],
  ["o", "application/octet-stream"],
  ["oa2", "application/vnd.fujitsu.oasys2"],
  ["oa3", "application/vnd.fujitsu.oasys3"],
  ["oas", "application/vnd.fujitsu.oasys"],
  ["obd", "application/x-msbinder"],
  ["oda", "application/oda"],
  ["odb", "application/vnd.oasis.opendocument.database"],
  ["odc", "application/vnd.oasis.opendocument.chart"],
  ["odf", "application/vnd.oasis.opendocument.formula"],
  ["odft", "application/vnd.oasis.opendocument.formula-template"],
  ["odg", "application/vnd.oasis.opendocument.graphics"],
  ["odi", "application/vnd.oasis.opendocument.image"],
  ["odm", "application/vnd.oasis.opendocument.text-master"],
  ["odp", "application/vnd.oasis.opendocument.presentation"],
  ["ods", "application/vnd.oasis.opendocument.spreadsheet"],
  ["odt", "application/vnd.oasis.opendocument.text"],
  ["oga", "audio/ogg"],
  ["ogv", "video/ogg"],
  ["ogx", "application/ogg"],
  ["omc", "application/x-omc"],
  ["omcd", "application/x-omcdatamaker"],
  ["omcr", "application/x-omcregerator"],
  ["onetoc", "application/onenote"],
  ["opf", "application/oebps-package+xml"],
  ["org", "application/vnd.lotus-organizer"],
  ["osf", "application/vnd.yamaha.openscoreformat"],
  ["osfpvg", "application/vnd.yamaha.openscoreformat.osfpvg+xml"],
  ["otc", "application/vnd.oasis.opendocument.chart-template"],
  ["otf", "application/x-font-otf"],
  ["otg", "application/vnd.oasis.opendocument.graphics-template"],
  ["oth", "application/vnd.oasis.opendocument.text-web"],
  ["oti", "application/vnd.oasis.opendocument.image-template"],
  ["otp", "application/vnd.oasis.opendocument.presentation-template"],
  ["ots", "application/vnd.oasis.opendocument.spreadsheet-template"],
  ["ott", "application/vnd.oasis.opendocument.text-template"],
  ["oxt", "application/vnd.openofficeorg.extension"],
  ["p", "text/x-pascal"],
  ["p10", ["application/pkcs10", "application/x-pkcs10"]],
  ["p12", ["application/pkcs-12", "application/x-pkcs12"]],
  ["p7a", "application/x-pkcs7-signature"],
  ["p7b", "application/x-pkcs7-certificates"],
  ["p7c", ["application/pkcs7-mime", "application/x-pkcs7-mime"]],
  ["p7m", ["application/pkcs7-mime", "application/x-pkcs7-mime"]],
  ["p7r", "application/x-pkcs7-certreqresp"],
  ["p7s", ["application/pkcs7-signature", "application/x-pkcs7-signature"]],
  ["p8", "application/pkcs8"],
  ["par", "text/plain-bas"],
  ["part", "application/pro_eng"],
  ["pas", "text/pascal"],
  ["paw", "application/vnd.pawaafile"],
  ["pbd", "application/vnd.powerbuilder6"],
  ["pbm", "image/x-portable-bitmap"],
  ["pcf", "application/x-font-pcf"],
  ["pcl", ["application/vnd.hp-pcl", "application/x-pcl"]],
  ["pclxl", "application/vnd.hp-pclxl"],
  ["pct", "image/x-pict"],
  ["pcurl", "application/vnd.curl.pcurl"],
  ["pcx", "image/x-pcx"],
  ["pdb", ["application/vnd.palm", "chemical/x-pdb"]],
  ["pdf", "application/pdf"],
  ["pfa", "application/x-font-type1"],
  ["pfr", "application/font-tdpfr"],
  ["pfunk", ["audio/make", "audio/make.my.funk"]],
  ["pfx", "application/x-pkcs12"],
  ["pgm", ["image/x-portable-graymap", "image/x-portable-greymap"]],
  ["pgn", "application/x-chess-pgn"],
  ["pgp", "application/pgp-signature"],
  ["pic", ["image/pict", "image/x-pict"]],
  ["pict", "image/pict"],
  ["pkg", "application/x-newton-compatible-pkg"],
  ["pki", "application/pkixcmp"],
  ["pkipath", "application/pkix-pkipath"],
  ["pko", ["application/ynd.ms-pkipko", "application/vnd.ms-pki.pko"]],
  ["pl", ["text/plain", "text/x-script.perl"]],
  ["plb", "application/vnd.3gpp.pic-bw-large"],
  ["plc", "application/vnd.mobius.plc"],
  ["plf", "application/vnd.pocketlearn"],
  ["pls", "application/pls+xml"],
  ["plx", "application/x-pixclscript"],
  ["pm", ["text/x-script.perl-module", "image/x-xpixmap"]],
  ["pm4", "application/x-pagemaker"],
  ["pm5", "application/x-pagemaker"],
  ["pma", "application/x-perfmon"],
  ["pmc", "application/x-perfmon"],
  ["pml", ["application/vnd.ctc-posml", "application/x-perfmon"]],
  ["pmr", "application/x-perfmon"],
  ["pmw", "application/x-perfmon"],
  ["png", "image/png"],
  ["pnm", ["application/x-portable-anymap", "image/x-portable-anymap"]],
  ["portpkg", "application/vnd.macports.portpkg"],
  ["pot", ["application/vnd.ms-powerpoint", "application/mspowerpoint"]],
  ["potm", "application/vnd.ms-powerpoint.template.macroenabled.12"],
  ["potx", "application/vnd.openxmlformats-officedocument.presentationml.template"],
  ["pov", "model/x-pov"],
  ["ppa", "application/vnd.ms-powerpoint"],
  ["ppam", "application/vnd.ms-powerpoint.addin.macroenabled.12"],
  ["ppd", "application/vnd.cups-ppd"],
  ["ppm", "image/x-portable-pixmap"],
  ["pps", ["application/vnd.ms-powerpoint", "application/mspowerpoint"]],
  ["ppsm", "application/vnd.ms-powerpoint.slideshow.macroenabled.12"],
  ["ppsx", "application/vnd.openxmlformats-officedocument.presentationml.slideshow"],
  ["ppt", ["application/vnd.ms-powerpoint", "application/mspowerpoint", "application/powerpoint", "application/x-mspowerpoint"]],
  ["pptm", "application/vnd.ms-powerpoint.presentation.macroenabled.12"],
  ["pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
  ["ppz", "application/mspowerpoint"],
  ["prc", "application/x-mobipocket-ebook"],
  ["pre", ["application/vnd.lotus-freelance", "application/x-freelance"]],
  ["prf", "application/pics-rules"],
  ["prt", "application/pro_eng"],
  ["ps", "application/postscript"],
  ["psb", "application/vnd.3gpp.pic-bw-small"],
  ["psd", ["application/octet-stream", "image/vnd.adobe.photoshop"]],
  ["psf", "application/x-font-linux-psf"],
  ["pskcxml", "application/pskc+xml"],
  ["ptid", "application/vnd.pvi.ptid1"],
  ["pub", "application/x-mspublisher"],
  ["pvb", "application/vnd.3gpp.pic-bw-var"],
  ["pvu", "paleovu/x-pv"],
  ["pwn", "application/vnd.3m.post-it-notes"],
  ["pwz", "application/vnd.ms-powerpoint"],
  ["py", "text/x-script.phyton"],
  ["pya", "audio/vnd.ms-playready.media.pya"],
  ["pyc", "application/x-bytecode.python"],
  ["pyv", "video/vnd.ms-playready.media.pyv"],
  ["qam", "application/vnd.epson.quickanime"],
  ["qbo", "application/vnd.intu.qbo"],
  ["qcp", "audio/vnd.qcelp"],
  ["qd3", "x-world/x-3dmf"],
  ["qd3d", "x-world/x-3dmf"],
  ["qfx", "application/vnd.intu.qfx"],
  ["qif", "image/x-quicktime"],
  ["qps", "application/vnd.publishare-delta-tree"],
  ["qt", "video/quicktime"],
  ["qtc", "video/x-qtc"],
  ["qti", "image/x-quicktime"],
  ["qtif", "image/x-quicktime"],
  ["qxd", "application/vnd.quark.quarkxpress"],
  ["ra", ["audio/x-realaudio", "audio/x-pn-realaudio", "audio/x-pn-realaudio-plugin"]],
  ["ram", "audio/x-pn-realaudio"],
  ["rar", "application/x-rar-compressed"],
  ["ras", ["image/cmu-raster", "application/x-cmu-raster", "image/x-cmu-raster"]],
  ["rast", "image/cmu-raster"],
  ["rcprofile", "application/vnd.ipunplugged.rcprofile"],
  ["rdf", "application/rdf+xml"],
  ["rdz", "application/vnd.data-vision.rdz"],
  ["rep", "application/vnd.businessobjects"],
  ["res", "application/x-dtbresource+xml"],
  ["rexx", "text/x-script.rexx"],
  ["rf", "image/vnd.rn-realflash"],
  ["rgb", "image/x-rgb"],
  ["rif", "application/reginfo+xml"],
  ["rip", "audio/vnd.rip"],
  ["rl", "application/resource-lists+xml"],
  ["rlc", "image/vnd.fujixerox.edmics-rlc"],
  ["rld", "application/resource-lists-diff+xml"],
  ["rm", ["application/vnd.rn-realmedia", "audio/x-pn-realaudio"]],
  ["rmi", "audio/mid"],
  ["rmm", "audio/x-pn-realaudio"],
  ["rmp", ["audio/x-pn-realaudio-plugin", "audio/x-pn-realaudio"]],
  ["rms", "application/vnd.jcp.javame.midlet-rms"],
  ["rnc", "application/relax-ng-compact-syntax"],
  ["rng", ["application/ringing-tones", "application/vnd.nokia.ringing-tone"]],
  ["rnx", "application/vnd.rn-realplayer"],
  ["roff", "application/x-troff"],
  ["rp", "image/vnd.rn-realpix"],
  ["rp9", "application/vnd.cloanto.rp9"],
  ["rpm", "audio/x-pn-realaudio-plugin"],
  ["rpss", "application/vnd.nokia.radio-presets"],
  ["rpst", "application/vnd.nokia.radio-preset"],
  ["rq", "application/sparql-query"],
  ["rs", "application/rls-services+xml"],
  ["rsd", "application/rsd+xml"],
  ["rt", ["text/richtext", "text/vnd.rn-realtext"]],
  ["rtf", ["application/rtf", "text/richtext", "application/x-rtf"]],
  ["rtx", ["text/richtext", "application/rtf"]],
  ["rv", "video/vnd.rn-realvideo"],
  ["s", "text/x-asm"],
  ["s3m", "audio/s3m"],
  ["saf", "application/vnd.yamaha.smaf-audio"],
  ["saveme", "application/octet-stream"],
  ["sbk", "application/x-tbook"],
  ["sbml", "application/sbml+xml"],
  ["sc", "application/vnd.ibm.secure-container"],
  ["scd", "application/x-msschedule"],
  ["scm", ["application/vnd.lotus-screencam", "video/x-scm", "text/x-script.guile", "application/x-lotusscreencam", "text/x-script.scheme"]],
  ["scq", "application/scvp-cv-request"],
  ["scs", "application/scvp-cv-response"],
  ["sct", "text/scriptlet"],
  ["scurl", "text/vnd.curl.scurl"],
  ["sda", "application/vnd.stardivision.draw"],
  ["sdc", "application/vnd.stardivision.calc"],
  ["sdd", "application/vnd.stardivision.impress"],
  ["sdkm", "application/vnd.solent.sdkm+xml"],
  ["sdml", "text/plain"],
  ["sdp", ["application/sdp", "application/x-sdp"]],
  ["sdr", "application/sounder"],
  ["sdw", "application/vnd.stardivision.writer"],
  ["sea", ["application/sea", "application/x-sea"]],
  ["see", "application/vnd.seemail"],
  ["seed", "application/vnd.fdsn.seed"],
  ["sema", "application/vnd.sema"],
  ["semd", "application/vnd.semd"],
  ["semf", "application/vnd.semf"],
  ["ser", "application/java-serialized-object"],
  ["set", "application/set"],
  ["setpay", "application/set-payment-initiation"],
  ["setreg", "application/set-registration-initiation"],
  ["sfd-hdstx", "application/vnd.hydrostatix.sof-data"],
  ["sfs", "application/vnd.spotfire.sfs"],
  ["sgl", "application/vnd.stardivision.writer-global"],
  ["sgm", ["text/sgml", "text/x-sgml"]],
  ["sgml", ["text/sgml", "text/x-sgml"]],
  ["sh", ["application/x-shar", "application/x-bsh", "application/x-sh", "text/x-script.sh"]],
  ["shar", ["application/x-bsh", "application/x-shar"]],
  ["shf", "application/shf+xml"],
  ["shtml", ["text/html", "text/x-server-parsed-html"]],
  ["sid", "audio/x-psid"],
  ["sis", "application/vnd.symbian.install"],
  ["sit", ["application/x-stuffit", "application/x-sit"]],
  ["sitx", "application/x-stuffitx"],
  ["skd", "application/x-koan"],
  ["skm", "application/x-koan"],
  ["skp", ["application/vnd.koan", "application/x-koan"]],
  ["skt", "application/x-koan"],
  ["sl", "application/x-seelogo"],
  ["sldm", "application/vnd.ms-powerpoint.slide.macroenabled.12"],
  ["sldx", "application/vnd.openxmlformats-officedocument.presentationml.slide"],
  ["slt", "application/vnd.epson.salt"],
  ["sm", "application/vnd.stepmania.stepchart"],
  ["smf", "application/vnd.stardivision.math"],
  ["smi", ["application/smil", "application/smil+xml"]],
  ["smil", "application/smil"],
  ["snd", ["audio/basic", "audio/x-adpcm"]],
  ["snf", "application/x-font-snf"],
  ["sol", "application/solids"],
  ["spc", ["text/x-speech", "application/x-pkcs7-certificates"]],
  ["spf", "application/vnd.yamaha.smaf-phrase"],
  ["spl", ["application/futuresplash", "application/x-futuresplash"]],
  ["spot", "text/vnd.in3d.spot"],
  ["spp", "application/scvp-vp-response"],
  ["spq", "application/scvp-vp-request"],
  ["spr", "application/x-sprite"],
  ["sprite", "application/x-sprite"],
  ["src", "application/x-wais-source"],
  ["sru", "application/sru+xml"],
  ["srx", "application/sparql-results+xml"],
  ["sse", "application/vnd.kodak-descriptor"],
  ["ssf", "application/vnd.epson.ssf"],
  ["ssi", "text/x-server-parsed-html"],
  ["ssm", "application/streamingmedia"],
  ["ssml", "application/ssml+xml"],
  ["sst", ["application/vnd.ms-pkicertstore", "application/vnd.ms-pki.certstore"]],
  ["st", "application/vnd.sailingtracker.track"],
  ["stc", "application/vnd.sun.xml.calc.template"],
  ["std", "application/vnd.sun.xml.draw.template"],
  ["step", "application/step"],
  ["stf", "application/vnd.wt.stf"],
  ["sti", "application/vnd.sun.xml.impress.template"],
  ["stk", "application/hyperstudio"],
  ["stl", ["application/vnd.ms-pkistl", "application/sla", "application/vnd.ms-pki.stl", "application/x-navistyle"]],
  ["stm", "text/html"],
  ["stp", "application/step"],
  ["str", "application/vnd.pg.format"],
  ["stw", "application/vnd.sun.xml.writer.template"],
  ["sub", "image/vnd.dvb.subtitle"],
  ["sus", "application/vnd.sus-calendar"],
  ["sv4cpio", "application/x-sv4cpio"],
  ["sv4crc", "application/x-sv4crc"],
  ["svc", "application/vnd.dvb.service"],
  ["svd", "application/vnd.svd"],
  ["svf", ["image/vnd.dwg", "image/x-dwg"]],
  ["svg", "image/svg+xml"],
  ["svr", ["x-world/x-svr", "application/x-world"]],
  ["swf", "application/x-shockwave-flash"],
  ["swi", "application/vnd.aristanetworks.swi"],
  ["sxc", "application/vnd.sun.xml.calc"],
  ["sxd", "application/vnd.sun.xml.draw"],
  ["sxg", "application/vnd.sun.xml.writer.global"],
  ["sxi", "application/vnd.sun.xml.impress"],
  ["sxm", "application/vnd.sun.xml.math"],
  ["sxw", "application/vnd.sun.xml.writer"],
  ["t", ["text/troff", "application/x-troff"]],
  ["talk", "text/x-speech"],
  ["tao", "application/vnd.tao.intent-module-archive"],
  ["tar", "application/x-tar"],
  ["tbk", ["application/toolbook", "application/x-tbook"]],
  ["tcap", "application/vnd.3gpp2.tcap"],
  ["tcl", ["text/x-script.tcl", "application/x-tcl"]],
  ["tcsh", "text/x-script.tcsh"],
  ["teacher", "application/vnd.smart.teacher"],
  ["tei", "application/tei+xml"],
  ["tex", "application/x-tex"],
  ["texi", "application/x-texinfo"],
  ["texinfo", "application/x-texinfo"],
  ["text", ["application/plain", "text/plain"]],
  ["tfi", "application/thraud+xml"],
  ["tfm", "application/x-tex-tfm"],
  ["tgz", ["application/gnutar", "application/x-compressed"]],
  ["thmx", "application/vnd.ms-officetheme"],
  ["tif", ["image/tiff", "image/x-tiff"]],
  ["tiff", ["image/tiff", "image/x-tiff"]],
  ["tmo", "application/vnd.tmobile-livetv"],
  ["torrent", "application/x-bittorrent"],
  ["tpl", "application/vnd.groove-tool-template"],
  ["tpt", "application/vnd.trid.tpt"],
  ["tr", "application/x-troff"],
  ["tra", "application/vnd.trueapp"],
  ["trm", "application/x-msterminal"],
  ["tsd", "application/timestamped-data"],
  ["tsi", "audio/tsp-audio"],
  ["tsp", ["application/dsptype", "audio/tsplayer"]],
  ["tsv", "text/tab-separated-values"],
  ["ttf", "application/x-font-ttf"],
  ["ttl", "text/turtle"],
  ["turbot", "image/florian"],
  ["twd", "application/vnd.simtech-mindmapper"],
  ["txd", "application/vnd.genomatix.tuxedo"],
  ["txf", "application/vnd.mobius.txf"],
  ["txt", "text/plain"],
  ["ufd", "application/vnd.ufdl"],
  ["uil", "text/x-uil"],
  ["uls", "text/iuls"],
  ["umj", "application/vnd.umajin"],
  ["uni", "text/uri-list"],
  ["unis", "text/uri-list"],
  ["unityweb", "application/vnd.unity"],
  ["unv", "application/i-deas"],
  ["uoml", "application/vnd.uoml+xml"],
  ["uri", "text/uri-list"],
  ["uris", "text/uri-list"],
  ["ustar", ["application/x-ustar", "multipart/x-ustar"]],
  ["utz", "application/vnd.uiq.theme"],
  ["uu", ["application/octet-stream", "text/x-uuencode"]],
  ["uue", "text/x-uuencode"],
  ["uva", "audio/vnd.dece.audio"],
  ["uvh", "video/vnd.dece.hd"],
  ["uvi", "image/vnd.dece.graphic"],
  ["uvm", "video/vnd.dece.mobile"],
  ["uvp", "video/vnd.dece.pd"],
  ["uvs", "video/vnd.dece.sd"],
  ["uvu", "video/vnd.uvvu.mp4"],
  ["uvv", "video/vnd.dece.video"],
  ["vcd", "application/x-cdlink"],
  ["vcf", "text/x-vcard"],
  ["vcg", "application/vnd.groove-vcard"],
  ["vcs", "text/x-vcalendar"],
  ["vcx", "application/vnd.vcx"],
  ["vda", "application/vda"],
  ["vdo", "video/vdo"],
  ["vew", "application/groupwise"],
  ["vis", "application/vnd.visionary"],
  ["viv", ["video/vivo", "video/vnd.vivo"]],
  ["vivo", ["video/vivo", "video/vnd.vivo"]],
  ["vmd", "application/vocaltec-media-desc"],
  ["vmf", "application/vocaltec-media-file"],
  ["voc", ["audio/voc", "audio/x-voc"]],
  ["vos", "video/vosaic"],
  ["vox", "audio/voxware"],
  ["vqe", "audio/x-twinvq-plugin"],
  ["vqf", "audio/x-twinvq"],
  ["vql", "audio/x-twinvq-plugin"],
  ["vrml", ["model/vrml", "x-world/x-vrml", "application/x-vrml"]],
  ["vrt", "x-world/x-vrt"],
  ["vsd", ["application/vnd.visio", "application/x-visio"]],
  ["vsf", "application/vnd.vsf"],
  ["vst", "application/x-visio"],
  ["vsw", "application/x-visio"],
  ["vtu", "model/vnd.vtu"],
  ["vxml", "application/voicexml+xml"],
  ["w60", "application/wordperfect6.0"],
  ["w61", "application/wordperfect6.1"],
  ["w6w", "application/msword"],
  ["wad", "application/x-doom"],
  ["wav", ["audio/wav", "audio/x-wav"]],
  ["wax", "audio/x-ms-wax"],
  ["wb1", "application/x-qpro"],
  ["wbmp", "image/vnd.wap.wbmp"],
  ["wbs", "application/vnd.criticaltools.wbs+xml"],
  ["wbxml", "application/vnd.wap.wbxml"],
  ["wcm", "application/vnd.ms-works"],
  ["wdb", "application/vnd.ms-works"],
  ["web", "application/vnd.xara"],
  ["weba", "audio/webm"],
  ["webm", "video/webm"],
  ["webp", "image/webp"],
  ["wg", "application/vnd.pmi.widget"],
  ["wgt", "application/widget"],
  ["wiz", "application/msword"],
  ["wk1", "application/x-123"],
  ["wks", "application/vnd.ms-works"],
  ["wm", "video/x-ms-wm"],
  ["wma", "audio/x-ms-wma"],
  ["wmd", "application/x-ms-wmd"],
  ["wmf", ["windows/metafile", "application/x-msmetafile"]],
  ["wml", "text/vnd.wap.wml"],
  ["wmlc", "application/vnd.wap.wmlc"],
  ["wmls", "text/vnd.wap.wmlscript"],
  ["wmlsc", "application/vnd.wap.wmlscriptc"],
  ["wmv", "video/x-ms-wmv"],
  ["wmx", "video/x-ms-wmx"],
  ["wmz", "application/x-ms-wmz"],
  ["woff", "application/x-font-woff"],
  ["word", "application/msword"],
  ["wp", "application/wordperfect"],
  ["wp5", ["application/wordperfect", "application/wordperfect6.0"]],
  ["wp6", "application/wordperfect"],
  ["wpd", ["application/wordperfect", "application/vnd.wordperfect", "application/x-wpwin"]],
  ["wpl", "application/vnd.ms-wpl"],
  ["wps", "application/vnd.ms-works"],
  ["wq1", "application/x-lotus"],
  ["wqd", "application/vnd.wqd"],
  ["wri", ["application/mswrite", "application/x-wri", "application/x-mswrite"]],
  ["wrl", ["model/vrml", "x-world/x-vrml", "application/x-world"]],
  ["wrz", ["model/vrml", "x-world/x-vrml"]],
  ["wsc", "text/scriplet"],
  ["wsdl", "application/wsdl+xml"],
  ["wspolicy", "application/wspolicy+xml"],
  ["wsrc", "application/x-wais-source"],
  ["wtb", "application/vnd.webturbo"],
  ["wtk", "application/x-wintalk"],
  ["wvx", "video/x-ms-wvx"],
  ["x-png", "image/png"],
  ["x3d", "application/vnd.hzn-3d-crossword"],
  ["xaf", "x-world/x-vrml"],
  ["xap", "application/x-silverlight-app"],
  ["xar", "application/vnd.xara"],
  ["xbap", "application/x-ms-xbap"],
  ["xbd", "application/vnd.fujixerox.docuworks.binder"],
  ["xbm", ["image/xbm", "image/x-xbm", "image/x-xbitmap"]],
  ["xdf", "application/xcap-diff+xml"],
  ["xdm", "application/vnd.syncml.dm+xml"],
  ["xdp", "application/vnd.adobe.xdp+xml"],
  ["xdr", "video/x-amt-demorun"],
  ["xdssc", "application/dssc+xml"],
  ["xdw", "application/vnd.fujixerox.docuworks"],
  ["xenc", "application/xenc+xml"],
  ["xer", "application/patch-ops-error+xml"],
  ["xfdf", "application/vnd.adobe.xfdf"],
  ["xfdl", "application/vnd.xfdl"],
  ["xgz", "xgl/drawing"],
  ["xhtml", "application/xhtml+xml"],
  ["xif", "image/vnd.xiff"],
  ["xl", "application/excel"],
  ["xla", ["application/vnd.ms-excel", "application/excel", "application/x-msexcel", "application/x-excel"]],
  ["xlam", "application/vnd.ms-excel.addin.macroenabled.12"],
  ["xlb", ["application/excel", "application/vnd.ms-excel", "application/x-excel"]],
  ["xlc", ["application/vnd.ms-excel", "application/excel", "application/x-excel"]],
  ["xld", ["application/excel", "application/x-excel"]],
  ["xlk", ["application/excel", "application/x-excel"]],
  ["xll", ["application/excel", "application/vnd.ms-excel", "application/x-excel"]],
  ["xlm", ["application/vnd.ms-excel", "application/excel", "application/x-excel"]],
  ["xls", ["application/vnd.ms-excel", "application/excel", "application/x-msexcel", "application/x-excel"]],
  ["xlsb", "application/vnd.ms-excel.sheet.binary.macroenabled.12"],
  ["xlsm", "application/vnd.ms-excel.sheet.macroenabled.12"],
  ["xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  ["xlt", ["application/vnd.ms-excel", "application/excel", "application/x-excel"]],
  ["xltm", "application/vnd.ms-excel.template.macroenabled.12"],
  ["xltx", "application/vnd.openxmlformats-officedocument.spreadsheetml.template"],
  ["xlv", ["application/excel", "application/x-excel"]],
  ["xlw", ["application/vnd.ms-excel", "application/excel", "application/x-msexcel", "application/x-excel"]],
  ["xm", "audio/xm"],
  ["xml", ["application/xml", "text/xml", "application/atom+xml", "application/rss+xml"]],
  ["xmz", "xgl/movie"],
  ["xo", "application/vnd.olpc-sugar"],
  ["xof", "x-world/x-vrml"],
  ["xop", "application/xop+xml"],
  ["xpi", "application/x-xpinstall"],
  ["xpix", "application/x-vnd.ls-xpix"],
  ["xpm", ["image/xpm", "image/x-xpixmap"]],
  ["xpr", "application/vnd.is-xpr"],
  ["xps", "application/vnd.ms-xpsdocument"],
  ["xpw", "application/vnd.intercon.formnet"],
  ["xslt", "application/xslt+xml"],
  ["xsm", "application/vnd.syncml+xml"],
  ["xspf", "application/xspf+xml"],
  ["xsr", "video/x-amt-showrun"],
  ["xul", "application/vnd.mozilla.xul+xml"],
  ["xwd", ["image/x-xwd", "image/x-xwindowdump"]],
  ["xyz", ["chemical/x-xyz", "chemical/x-pdb"]],
  ["yang", "application/yang"],
  ["yin", "application/yin+xml"],
  ["z", ["application/x-compressed", "application/x-compress"]],
  ["zaz", "application/vnd.zzazz.deck+xml"],
  ["zip", ["application/zip", "multipart/x-zip", "application/x-zip-compressed", "application/x-compressed"]],
  ["zir", "application/vnd.zul"],
  ["zmm", "application/vnd.handheld-entertainment+xml"],
  ["zoo", "application/octet-stream"],
  ["zsh", "text/x-script.zsh"]
]);
function detectMimeType(filename) {
  if (!filename) {
    return defaultMimeType;
  }
  const parsed = path2.parse(filename);
  const extension = (parsed.ext.substr(1) || parsed.name || "").split("?").shift().trim().toLowerCase();
  const value = extensions.has(extension) ? extensions.get(extension) : defaultMimeType;
  if (Array.isArray(value)) {
    return value[0];
  }
  return value;
}
function detectExtension(mimeType) {
  if (!mimeType) {
    return defaultExtension;
  }
  const parts = mimeType.toLowerCase().trim().split("/");
  const rootType = parts.shift().trim();
  const subType = parts.join("/").trim();
  if (mimeTypes.has(rootType + "/" + subType)) {
    const value = mimeTypes.get(rootType + "/" + subType);
    if (Array.isArray(value)) {
      return value[0];
    }
    return value;
  }
  switch (rootType) {
    case "text":
      return "txt";
    default:
      return "bin";
  }
}

// node_modules/nodemailer/dist/esm/mime-node/index.js
import crypto2 from "node:crypto";
import fs3 from "node:fs";
import { PassThrough as PassThrough2, finished as finished2, pipeline } from "node:stream";
import urlModule from "node:url";

// node_modules/nodemailer/dist/esm/base64/index.js
import { Transform } from "node:stream";
function encode2(buffer) {
  if (typeof buffer === "string") {
    buffer = Buffer.from(buffer, "utf-8");
  }
  return buffer.toString("base64");
}
function normalizeLineLength(lineLength) {
  const length = Math.floor(Number(lineLength));
  return Number.isFinite(length) && length >= 1 ? length : 76;
}
function wrapBuffer(src, lineLength, final) {
  const lines = Math.ceil(src.length / lineLength);
  const complete = Math.max(lines - 1, 0);
  let rest = src.length - complete * lineLength;
  const output = Buffer.allocUnsafe(complete * (lineLength + 2) + (final ? rest : 0));
  let to = 0;
  for (let from = 0; from < complete * lineLength; from += lineLength) {
    src.copy(output, to, from, from + lineLength);
    to += lineLength;
    output[to++] = 13;
    output[to++] = 10;
  }
  if (final) {
    to += src.copy(output, to, complete * lineLength);
    rest = 0;
  }
  if (to !== output.length) {
    throw new Error("Unexpected wrapped length");
  }
  return { output, rest };
}
var Encoder = class extends Transform {
  constructor(options) {
    super();
    this.options = options || {};
    if (this.options.lineLength !== false) {
      this.options.lineLength = normalizeLineLength(this.options.lineLength);
    }
    this._curLine = "";
    this._remainingBytes = false;
    this.inputBytes = 0;
    this.outputBytes = 0;
  }
  /**
   * Emits the encoded characters `b64` that follow the current line, keeping what can not be
   * emitted yet as the new current line
   *
   * @internal
   */
  _emit(b64, final) {
    const src = Buffer.from(this._curLine + b64, "latin1");
    if (!src.length) {
      return;
    }
    let output = src;
    if (this.options.lineLength) {
      const wrapped = wrapBuffer(src, this.options.lineLength, final);
      output = wrapped.output;
      this._curLine = wrapped.rest ? src.toString("latin1", src.length - wrapped.rest) : "";
    } else {
      this._curLine = "";
    }
    if (output.length) {
      this.outputBytes += output.length;
      this.push(output);
    }
  }
  /** @internal */
  _transform(chunk, encoding, done) {
    let buf = encoding !== "buffer" ? Buffer.from(chunk, encoding) : chunk;
    if (!buf || !buf.length) {
      return done();
    }
    this.inputBytes += buf.length;
    if (this._remainingBytes) {
      buf = Buffer.concat([this._remainingBytes, buf], this._remainingBytes.length + buf.length);
      this._remainingBytes = false;
    }
    const extra = buf.length % 3;
    if (extra) {
      this._remainingBytes = buf.subarray(buf.length - extra);
      buf = buf.subarray(0, buf.length - extra);
    }
    this._emit(encode2(buf), false);
    done();
  }
  /** @internal */
  _flush(done) {
    this._emit(this._remainingBytes ? encode2(this._remainingBytes) : "", true);
    this._remainingBytes = false;
    done();
  }
};

// node_modules/nodemailer/dist/esm/qp/index.js
import { Transform as Transform2 } from "node:stream";
var MIN_LINE_LENGTH = 4;
var QP_RANGES = [
  [9],
  // <TAB>
  [10],
  // <LF>
  [13],
  // <CR>
  [32, 60],
  // <SP>!"#$%&'()*+,-./0123456789:;
  [62, 126]
  // >?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\]^_`abcdefghijklmnopqrstuvwxyz{|}
];
var QP_LITERAL = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  QP_LITERAL[i] = checkRanges(i, QP_RANGES) ? 1 : 0;
}
var HEX_DIGITS = Buffer.from("0123456789ABCDEF", "latin1");
var isWhitespace = (c) => c === 32 || c === 9;
function encode3(buffer) {
  return encodeBytes(typeof buffer === "string" ? Buffer.from(buffer, "utf-8") : buffer);
}
function encodeBytes(buffer, next, binary, previous) {
  const len = buffer.length;
  const output = Buffer.allocUnsafe(len * 3);
  let pos = 0;
  for (let i = 0; i < len; i++) {
    const ord = buffer[i];
    const following = i + 1 < len ? buffer[i + 1] : next;
    const lineBreakByte = binary && (ord === 13 || ord === 10) ? ord === 13 ? following === 10 : (i > 0 ? buffer[i - 1] : previous) === 13 : true;
    if (QP_LITERAL[ord] && lineBreakByte && !(isWhitespace(ord) && (following === void 0 || following === 10 || following === 13))) {
      output[pos++] = ord;
      continue;
    }
    output[pos++] = 61;
    output[pos++] = HEX_DIGITS[Math.floor(ord / 16)];
    output[pos++] = HEX_DIGITS[ord % 16];
  }
  return output.toString("latin1", 0, pos);
}
function wrap(str, lineLength) {
  str = (str || "").toString();
  lineLength = Math.max(Number(lineLength) || 76, MIN_LINE_LENGTH);
  if (str.length <= lineLength) {
    return str;
  }
  let pos = 0;
  const len = str.length;
  let match, code, line;
  const lineMargin = Math.floor(lineLength / 3);
  let result = "";
  while (pos < len) {
    line = str.substr(pos, lineLength);
    if (match = line.match(/\r\n/)) {
      line = line.substr(0, match.index + match[0].length);
      result += line;
      pos += line.length;
      continue;
    }
    if (line.substr(-1) === "\n") {
      result += line;
      pos += line.length;
      continue;
    }
    if (match = line.substr(-lineMargin).match(/\n.*?$/)) {
      line = line.substr(0, line.length - (match[0].length - 1));
      result += line;
      pos += line.length;
      continue;
    }
    if (line.length > lineLength - lineMargin && (match = line.substr(-lineMargin).match(/[ \t.,!?][^ \t.,!?]*$/))) {
      line = line.substr(0, line.length - (match[0].length - 1));
    } else if (line.match(/[=][\da-f]{0,2}$/i)) {
      if (match = line.match(/[=][\da-f]{0,1}$/i)) {
        line = line.substr(0, line.length - match[0].length);
      }
      while (line.length > 3 && line.length < len - pos && !line.match(/^(?:=[\da-f]{2}){1,4}$/i) && (match = line.match(/[=][\da-f]{2}$/gi))) {
        code = parseInt(match[0].substr(1, 2), 16);
        if (code < 128) {
          break;
        }
        line = line.substr(0, line.length - 3);
        if (code >= 192) {
          break;
        }
      }
    }
    if (!line.length) {
      line = str.substr(pos, lineLength);
    }
    if (pos + line.length < len && line.substr(-1) !== "\n") {
      if (line.length === lineLength && line.match(/[=][\da-f]{2}$/i)) {
        line = line.substr(0, line.length - 3);
      } else if (line.length === lineLength) {
        line = line.substr(0, line.length - 1);
      }
      pos += line.length;
      line += "=\r\n";
    } else {
      pos += line.length;
    }
    result += line;
  }
  return result;
}
function checkRanges(nr, ranges) {
  for (let i = ranges.length - 1; i >= 0; i--) {
    const range = ranges[i];
    if (!range.length) {
      continue;
    }
    if (range.length === 1 && nr === range[0]) {
      return true;
    }
    if (range.length === 2 && nr >= range[0] && nr <= range[1]) {
      return true;
    }
  }
  return false;
}
var ENCODE_SLICE_SIZE = 64 * 1024;
var Encoder2 = class extends Transform2 {
  constructor(options) {
    super();
    this.options = options || {};
    if (this.options.lineLength !== false) {
      this.options.lineLength = this.options.lineLength || 76;
    }
    this._curLine = "";
    this._remainingBytes = false;
    this._lastByte = void 0;
    this.inputBytes = 0;
    this.outputBytes = 0;
  }
  /** @internal */
  _transform(chunk, encoding, done) {
    let buf = encoding !== "buffer" ? Buffer.from(chunk, encoding) : chunk;
    if (!buf || !buf.length) {
      return done();
    }
    this.inputBytes += buf.length;
    if (this._remainingBytes) {
      buf = Buffer.concat([this._remainingBytes, buf], this._remainingBytes.length + buf.length);
      this._remainingBytes = false;
    }
    let end = buf.length;
    while (end > 0 && (isWhitespace(buf[end - 1]) || this.options.binary && buf[end - 1] === 13)) {
      end--;
    }
    if (buf.length - end <= ENCODE_SLICE_SIZE) {
      this._remainingBytes = end < buf.length ? Buffer.from(buf.subarray(end)) : false;
      buf = buf.subarray(0, end);
    }
    this._encodeSlices(buf);
    done();
  }
  /** @internal */
  _flush(done) {
    if (this._remainingBytes) {
      this._encodeSlices(this._remainingBytes);
      this._remainingBytes = false;
    }
    if (this._curLine) {
      this.outputBytes += this._curLine.length;
      this.push(this._curLine, "ascii");
      this._curLine = "";
    }
    done();
  }
  /**
   * Encodes the input in slices of ENCODE_SLICE_SIZE bytes. Each slice is told the byte that
   * follows it, so a slice that ends in whitespace is encoded as if it was not split
   *
   * @internal
   */
  _encodeSlices(buf) {
    for (let start = 0; start < buf.length; start += ENCODE_SLICE_SIZE) {
      const end = Math.min(start + ENCODE_SLICE_SIZE, buf.length);
      this._encodeSlice(buf.subarray(start, end), end < buf.length ? buf[end] : void 0);
      this._lastByte = buf[end - 1];
    }
  }
  /** @internal */
  _encodeSlice(buf, next) {
    let qp;
    if (this.options.lineLength) {
      qp = wrap(this._curLine + encodeBytes(buf, next, this.options.binary, this._lastByte), this.options.lineLength);
      const lastLF = qp.lastIndexOf("\n");
      this._curLine = qp.substring(lastLF + 1);
      qp = qp.substring(0, lastLF + 1);
      if (qp) {
        this.outputBytes += qp.length;
        this.push(qp, "ascii");
      }
    } else {
      qp = encodeBytes(buf, next, this.options.binary, this._lastByte);
      this.outputBytes += qp.length;
      this.push(qp, "ascii");
    }
  }
};

// node_modules/nodemailer/dist/esm/mime-funcs/index.js
function isPlainText(value, isParam) {
  const re = isParam ? /[\x00-\x1f\x7f"\u0080-\uFFFF]/ : /[\x00-\x08\x0b\x0c\x0e-\x1f\u0080-\uFFFF]/;
  return typeof value === "string" && !re.test(value);
}
function isPlainParamValue(value) {
  return isPlainText(value, true) && !value.includes("=?");
}
function quoteString(value) {
  return '"' + (value || "").toString().replace(/["\\]/g, "\\$&") + '"';
}
function hasLongerLines(str, lineLength) {
  if (str.length > 128 * 1024) {
    return true;
  }
  return new RegExp("^.{" + (lineLength + 1) + ",}", "m").test(str);
}
function encodeWord(data, mimeWordEncoding, maxLength) {
  mimeWordEncoding = (mimeWordEncoding || "Q").toString().toUpperCase().trim().charAt(0);
  maxLength = maxLength || 0;
  let encodedStr;
  const toCharset = "UTF-8";
  if (maxLength && maxLength > 7 + toCharset.length) {
    maxLength -= 7 + toCharset.length;
  }
  if (mimeWordEncoding === "Q") {
    encodedStr = encode3(data).replace(/[^a-z0-9!*+\-/=]/gi, (chr) => {
      const ord = chr.charCodeAt(0).toString(16).toUpperCase();
      if (chr === " ") {
        return "_";
      }
      return "=" + (ord.length === 1 ? "0" + ord : ord);
    });
  } else if (mimeWordEncoding === "B") {
    encodedStr = typeof data === "string" ? data : data.toString("utf-8");
    maxLength = maxLength ? Math.max(3, (maxLength - maxLength % 4) / 4 * 3) : 0;
  }
  if (maxLength && (mimeWordEncoding !== "B" ? encodedStr : encode2(data)).length > maxLength) {
    if (mimeWordEncoding === "Q") {
      encodedStr = splitMimeEncodedString(encodedStr, maxLength).join("?= =?" + toCharset + "?" + mimeWordEncoding + "?");
    } else {
      const parts = [];
      let lpart = "";
      for (let i = 0, len = encodedStr.length; i < len; i++) {
        let chr = encodedStr.charAt(i);
        if (/[\ud800-\udbff]/.test(chr) && /[\udc00-\udfff]/.test(encodedStr.charAt(i + 1))) {
          chr += encodedStr.charAt(++i);
        }
        if (Buffer.byteLength(lpart + chr) <= maxLength || i === 0) {
          lpart += chr;
        } else {
          parts.push(encode2(lpart));
          lpart = chr;
        }
      }
      if (lpart) {
        parts.push(encode2(lpart));
      }
      if (parts.length > 1) {
        encodedStr = parts.join("?= =?" + toCharset + "?" + mimeWordEncoding + "?");
      } else {
        encodedStr = parts.join("");
      }
    }
  } else if (mimeWordEncoding === "B") {
    encodedStr = encode2(data);
  }
  return "=?" + toCharset + "?" + mimeWordEncoding + "?" + encodedStr + (encodedStr.substr(-2) === "?=" ? "" : "?=");
}
function encodeWords(value, mimeWordEncoding, maxLength, encodeAll) {
  maxLength = maxLength || 0;
  let firstSpecial = -1;
  let lastSpecial = -1;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code === 34 || code >= 128) {
      if (firstSpecial < 0) {
        firstSpecial = i;
      }
      lastSpecial = i;
    }
  }
  if (firstSpecial < 0) {
    return value;
  }
  if (encodeAll) {
    return encodeWord(value, mimeWordEncoding, maxLength);
  }
  let startIndex = firstSpecial;
  while (startIndex > 0 && !/\s/.test(value.charAt(startIndex - 1))) {
    startIndex--;
  }
  let endIndex = lastSpecial + 1;
  while (endIndex < value.length && !/\s/.test(value.charAt(endIndex))) {
    endIndex++;
  }
  return (startIndex ? value.substr(0, startIndex) : "") + encodeWord(value.substring(startIndex, endIndex), mimeWordEncoding || "Q", maxLength) + (endIndex < value.length ? value.substr(endIndex) : "");
}
function buildHeaderValue(structured) {
  const paramsArray = [];
  Object.keys(structured.params || {}).forEach((key) => {
    const value2 = structured.params[key];
    const param = key.replace(/[\x00-\x1f\x7f]/g, "");
    if (!isPlainParamValue(value2) || value2.length >= 75) {
      buildHeaderParam(param, value2, 50).forEach((encodedParam) => {
        if (!/[\s"\\;:/=(),<>@[\]?]|^[-']|'$/.test(encodedParam.value) || encodedParam.key.substr(-1) === "*") {
          paramsArray.push(encodedParam.key + "=" + encodedParam.value);
        } else {
          paramsArray.push(encodedParam.key + "=" + JSON.stringify(encodedParam.value));
        }
      });
    } else if (!value2.length || /[\s'"\\;:/=(),<>@[\]?]|^-/.test(value2)) {
      paramsArray.push(param + "=" + JSON.stringify(value2));
    } else {
      paramsArray.push(param + "=" + value2);
    }
  });
  const value = typeof structured.value === "string" ? structured.value.replace(/[\x00-\x1f\x7f]/g, "") : structured.value;
  return value + (paramsArray.length ? "; " + paramsArray.join("; ") : "");
}
function buildHeaderParam(key, data, maxLength) {
  const list = [];
  let encodedStr = typeof data === "string" ? data : (data || "").toString();
  let chr;
  let line;
  let startPos = 0;
  let i, len;
  maxLength = maxLength || 50;
  if (isPlainParamValue(data)) {
    if (encodedStr.length <= maxLength) {
      return [
        {
          key,
          value: encodedStr
        }
      ];
    }
    encodedStr = encodedStr.replace(new RegExp(".{" + maxLength + "}", "g"), (str) => {
      list.push({
        line: str
      });
      return "";
    });
    if (encodedStr) {
      list.push({
        line: encodedStr
      });
    }
  } else {
    if (/[\uD800-\uDBFF]/.test(encodedStr)) {
      const encodedStrArr = [];
      for (i = 0, len = encodedStr.length; i < len; i++) {
        chr = encodedStr.charAt(i);
        if (/[\ud800-\udbff]/.test(chr) && /[\udc00-\udfff]/.test(encodedStr.charAt(i + 1))) {
          chr += encodedStr.charAt(i + 1);
          encodedStrArr.push(chr);
          i++;
        } else {
          encodedStrArr.push(chr);
        }
      }
      encodedStr = encodedStrArr;
    }
    line = "utf-8''";
    let encoded = true;
    startPos = 0;
    for (i = 0, len = encodedStr.length; i < len; i++) {
      chr = encodedStr[i];
      if (encoded) {
        chr = safeEncodeURIComponent(chr);
      } else {
        chr = chr === " " ? chr : safeEncodeURIComponent(chr);
        if (chr !== encodedStr[i]) {
          if ((safeEncodeURIComponent(line) + chr).length >= maxLength) {
            list.push({
              line,
              encoded
            });
            line = "";
            encoded = true;
          } else {
            encoded = true;
            i = startPos;
            line = "";
            continue;
          }
        }
      }
      if ((line + chr).length >= maxLength) {
        list.push({
          line,
          encoded
        });
        line = chr = encodedStr[i] === " " ? " " : safeEncodeURIComponent(encodedStr[i]);
        if (chr === encodedStr[i]) {
          encoded = false;
          startPos = i - 1;
        } else {
          encoded = true;
        }
      } else {
        line += chr;
      }
    }
    if (line) {
      list.push({
        line,
        encoded
      });
    }
  }
  return list.map((item, i2) => ({
    // encoded lines: {name}*{part}*
    // unencoded lines: {name}*{part}
    // if any line needs to be encoded then the first line (part==0) is always encoded
    key: key + "*" + i2 + (item.encoded ? "*" : ""),
    value: item.line
  }));
}
var TOKEN = /^[^\x00-\x20\x7f()<>@,;:\\"/[\]?=]+$/;
function _findCommentEnd(str, start) {
  let depth = 0;
  for (let i = start, len = str.length; i < len; i++) {
    const c = str.charAt(i);
    if (c === "\\") {
      i++;
    } else if (c === "(") {
      depth++;
    } else if (c === ")" && --depth === 0) {
      return i;
    }
  }
  return -1;
}
function _isParamName(name2) {
  return !!name2 && !isProtoKey(name2);
}
function parseHeaderValue(str, options) {
  const response = {
    value: "",
    params: {}
  };
  let stripComments = !!options?.stripComments;
  const setParam = (name2, value2) => {
    name2 = name2.toLowerCase();
    if (_isParamName(name2) && !Object.prototype.hasOwnProperty.call(response.params, name2)) {
      response.params[name2] = value2;
    }
  };
  let key = false;
  let value = "";
  let stage = "value";
  let quote = false;
  let escaped = false;
  let chr;
  let pendingSpace = "";
  let quoteClosed = false;
  const flushSpace = () => {
    if (value.length) {
      value += pendingSpace;
    }
    pendingSpace = "";
  };
  const addChr = (c) => {
    flushSpace();
    value += c;
  };
  const takeValue = () => {
    const taken = value;
    value = "";
    pendingSpace = "";
    quoteClosed = false;
    return taken;
  };
  const storeValue = () => {
    const taken = takeValue();
    if (key === false) {
      response.value = taken;
    } else {
      setParam(key, taken);
    }
  };
  const storeEmptyKey = () => {
    setParam(takeValue().trim(), "");
  };
  for (let i = 0, len = str.length; i < len; i++) {
    chr = str.charAt(i);
    if (stripComments && chr === "(" && !quote && !quoteClosed && !(stage === "value" && key !== false && !pendingSpace)) {
      let end = _findCommentEnd(str, i);
      if (end < 0 && str.indexOf(";", i) < 0) {
        end = len - 1;
      }
      if (end >= 0) {
        i = end;
        continue;
      }
      stripComments = false;
    }
    if (stage === "key") {
      if (chr === "=") {
        key = takeValue().trim();
        stage = "value";
        continue;
      }
      if (chr === ";") {
        storeEmptyKey();
        continue;
      }
      value += chr;
    } else {
      if (quoteClosed && chr !== ";") {
        escaped = false;
        continue;
      }
      if (escaped) {
        addChr(chr);
      } else if (quote && chr === "\\") {
        escaped = true;
        continue;
      } else if (quote && chr === quote) {
        quote = false;
        quoteClosed = true;
      } else if (!quote && chr === '"') {
        quote = chr;
        flushSpace();
      } else if (!quote && chr === ";") {
        storeValue();
        stage = "key";
      } else if (!quote && (chr === " " || chr === "	")) {
        pendingSpace += chr;
      } else {
        addChr(chr);
      }
      escaped = false;
    }
  }
  if (stage === "value") {
    storeValue();
  } else {
    storeEmptyKey();
  }
  const continuations = /* @__PURE__ */ new Map();
  Object.keys(response.params).forEach((key2) => {
    const match = key2.match(/(\*(\d+)|\*(\d+)\*|\*)$/);
    if (!match) {
      return;
    }
    const actualKey = key2.substr(0, match.index);
    const nr = Number(match[2] || match[3]) || 0;
    const encoded = match[0].substr(-1) === "*";
    let value2 = response.params[key2];
    delete response.params[key2];
    if (!_isParamName(actualKey)) {
      return;
    }
    let continuation = continuations.get(actualKey);
    if (!continuation) {
      continuation = { charset: false, sections: [] };
      continuations.set(actualKey, continuation);
    }
    const charsetMatch = nr === 0 && encoded ? value2.match(/^([^']*)'[^']*'(.*)$/) : null;
    if (charsetMatch) {
      continuation.charset = TOKEN.test(charsetMatch[1]) ? charsetMatch[1] : "iso-8859-1";
      value2 = charsetMatch[2];
    }
    continuation.sections.push({ nr, value: value2, encoded });
  });
  continuations.forEach((continuation, key2) => {
    if (Object.prototype.hasOwnProperty.call(response.params, key2)) {
      return;
    }
    continuation.sections.sort((a, b) => a.nr - b.nr);
    if (!continuation.charset) {
      response.params[key2] = continuation.sections.map((section) => section.value).join("");
      return;
    }
    response.params[key2] = "=?" + continuation.charset + "?Q?" + continuation.sections.map(_encodeContinuationSection).join("") + "?=";
  });
  return response;
}
function _encodeContinuationSection(section) {
  const specials = section.encoded ? /[=?_\s]/g : /[=?_\s%]/g;
  return section.value.replace(specials, (s) => {
    const c = s.charCodeAt(0).toString(16);
    if (s === " ") {
      return "_";
    }
    return "%" + (c.length < 2 ? "0" : "") + c;
  }).replace(/%/g, "=");
}
function detectExtension2(mimeType) {
  return detectExtension(mimeType);
}
function detectMimeType2(extension) {
  return detectMimeType(extension);
}
function foldLines(str, lineLength, afterSpace) {
  str = (str || "").toString();
  lineLength = lineLength || 76;
  let pos = 0;
  const len = str.length;
  let result = "";
  let line, match;
  while (pos < len) {
    line = str.substr(pos, lineLength);
    if (line.length < lineLength) {
      result += line;
      break;
    }
    if (match = line.match(/^[^\n\r]*(\r?\n|\r)/)) {
      line = match[0];
      result += line;
      pos += line.length;
      continue;
    } else if ((match = line.match(/(\s+)[^\s]*$/)) && match[0].length - (afterSpace ? (match[1] || "").length : 0) < line.length) {
      line = line.substr(0, line.length - (match[0].length - (afterSpace ? (match[1] || "").length : 0)));
    } else if (match = str.substr(pos + line.length).match(/^[^\s]+(\s*)/)) {
      line = line + match[0].substr(0, match[0].length - (!afterSpace ? (match[1] || "").length : 0));
    }
    result += line;
    pos += line.length;
    if (pos < len) {
      result += "\r\n";
    }
  }
  return result;
}
function splitMimeEncodedString(str, maxlen) {
  const lines = [];
  let curLine, fallbackLine, match, chr, done;
  maxlen = Math.max(maxlen || 0, 12);
  while (str.length) {
    curLine = str.substr(0, maxlen);
    if (match = curLine.match(/[=][0-9A-F]?$/i)) {
      curLine = curLine.substr(0, match.index);
    }
    fallbackLine = curLine.length ? curLine : str.substr(0, maxlen);
    done = false;
    while (!done && curLine.length) {
      done = true;
      if (match = str.substr(curLine.length).match(/^[=]([0-9A-F]{2})/i)) {
        chr = parseInt(match[1], 16);
        if (chr < 194 && chr > 127) {
          curLine = curLine.substr(0, curLine.length - 3);
          done = false;
        }
      }
    }
    if (!curLine.length) {
      curLine = fallbackLine;
    }
    lines.push(curLine);
    str = str.substr(curLine.length);
  }
  return lines;
}
function encodeURICharComponent(chr) {
  let res = "";
  let ord = chr.charCodeAt(0).toString(16).toUpperCase();
  if (ord.length % 2) {
    ord = "0" + ord;
  }
  if (ord.length > 2) {
    for (let i = 0, len = ord.length / 2; i < len; i++) {
      res += "%" + ord.substr(i, 2);
    }
  } else {
    res += "%" + ord;
  }
  return res;
}
function safeEncodeURIComponent(str) {
  str = (str || "").toString();
  try {
    str = encodeURIComponent(str);
  } catch (_E) {
    str = encodeURIComponent(Buffer.from(str, "utf-8").toString("utf-8"));
  }
  return str.replace(/[\x00-\x1F *'()<>@,;:\\"[\]?=\u007F-\uFFFF]/g, (chr) => encodeURICharComponent(chr));
}

// node_modules/nodemailer/dist/esm/addressparser/index.js
var TOKEN_OPERATOR = 1;
var TOKEN_NO_BREAK = 2;
var TOKEN_DIRTY = 4;
var TOKEN_ESCAPES = 8;
var TOKEN_STARTS_ESCAPED = 16;
var TokenList = class {
  constructor(str) {
    this.str = str;
    this.slots = new Int32Array(48);
    this.length = 0;
    this.cleaned = /* @__PURE__ */ new Map();
  }
  /**
   * Appends a token
   *
   * @param kind Kind and flags of the token
   * @param start Offset of its first character
   * @param end Offset just past its last character
   * @return Index of the token
   */
  push(kind, start, end) {
    if ((this.length + 1) * 3 > this.slots.length) {
      const grown = new Int32Array(this.slots.length * 2);
      grown.set(this.slots);
      this.slots = grown;
    }
    const at = this.length * 3;
    this.slots[at] = kind;
    this.slots[at + 1] = start;
    this.slots[at + 2] = end;
    return this.length++;
  }
  /**
   * The character of an operator token, an empty string for a text run
   */
  operatorAt(index) {
    const at = index * 3;
    return this.slots[at] & TOKEN_OPERATOR ? this.str.charAt(this.slots[at + 1]) : "";
  }
  /**
   * Whether a token is an operator
   */
  isOperator(index) {
    return (this.slots[index * 3] & TOKEN_OPERATOR) !== 0;
  }
  /**
   * Whether the next character continues the run of a token without whitespace in between
   */
  noBreak(index) {
    return (this.slots[index * 3] & TOKEN_NO_BREAK) !== 0;
  }
  /**
   * Value of a token
   */
  value(index) {
    const cleaned = this.cleaned.get(index);
    if (cleaned !== void 0) {
      return cleaned;
    }
    return this.str.slice(this.slots[index * 3 + 1], this.slots[index * 3 + 2]);
  }
};
var DOMAIN_LITERAL_TAIL = /@(\[[^[\]\\]*\])$/;
function _domainAt(address) {
  const literal = address.charAt(address.length - 1) === "]" ? DOMAIN_LITERAL_TAIL.exec(address) : null;
  return literal ? address.length - literal[1].length - 1 : address.lastIndexOf("@");
}
function _quoteLocalPart(address) {
  const lastAt = _domainAt(address);
  if (lastAt < 0) {
    return address;
  }
  const user = address.substr(0, lastAt);
  if (/^[^\s"(),:;<>@[\\\]]+$/.test(user) || /^"(?:[^"\\]|\\[\s\S])*"$/.test(user)) {
    return address;
  }
  return '"' + user.replace(/["\\]/g, "\\$&") + '"@' + address.substr(lastAt + 1);
}
var HAS_WHITESPACE = /\s/;
var QUOTED_LOCAL_ADDR = /^("(?:[^"\\]|\\[\s\S])*"@\S+)(?:\s+([\s\S]+))?$/;
var ADDR_SPEC = /^[^@\s]+@[^@\s]+$/;
var LITERAL_ADDR_SPEC = /^[^@\s]+@\[[^[\]\\\s]*\]$/;
var QUOTED_LOCAL_DOMAIN = /^@(?:[^@\s"]+|\[[^[\]\\\s]*\])$/;
function _isAddrSpec(value) {
  return ADDR_SPEC.test(value) || LITERAL_ADDR_SPEC.test(value);
}
var LOOSE_ADDR_SPEC = /^[^@\s]+@\S+$/;
var LOOSE_TEXT_ADDR = /\s*\b[^@\s]+@[^\s]+\b\s*/y;
function _isSpaceCode(code) {
  return code === 32 || code >= 9 && code <= 13 || code === 160 || code === 5760 || code >= 8192 && code <= 8202 || code === 8232 || code === 8233 || code === 8239 || code === 8287 || code === 12288 || code === 65279;
}
function _isWordCode(code) {
  return code >= 48 && code <= 57 || code >= 65 && code <= 90 || code >= 97 && code <= 122 || code === 95;
}
function _isBoundary(text, at) {
  return _isWordCode(text.charCodeAt(at - 1)) !== _isWordCode(text.charCodeAt(at));
}
function _indexOfAt(text, from, to) {
  for (let i = from; i < to; i++) {
    if (text.charCodeAt(i) === 64) {
      return i;
    }
  }
  return -1;
}
var LEADING_QUOTED_STRING = /^"(?:[^"\\]|\\[\s\S])*"/;
function _joinAtSpacing(value, at) {
  if (at < 0) {
    return value;
  }
  let start = at;
  while (start > 0 && _isSpaceCode(value.charCodeAt(start - 1))) {
    start--;
  }
  let end = at + 1;
  while (end < value.length && _isSpaceCode(value.charCodeAt(end))) {
    end++;
  }
  return start === at && end === at + 1 ? value : value.slice(0, start) + "@" + value.slice(end);
}
function _collapseAtSpacing(value) {
  const quoted = LEADING_QUOTED_STRING.exec(value);
  if (quoted) {
    let at2 = quoted[0].length;
    while (at2 < value.length && _isSpaceCode(value.charCodeAt(at2))) {
      at2++;
    }
    if (value.charAt(at2) === "@" && value.indexOf("@", at2 + 1) < 0) {
      return _joinAtSpacing(value, at2);
    }
  }
  const at = value.indexOf("@");
  if (at < 0 || value.indexOf("@", at + 1) >= 0 || value.lastIndexOf('"') > at) {
    return value;
  }
  return _joinAtSpacing(value, at);
}
function _looseAddressStart(text) {
  const len = text.length;
  let pos = 0;
  while (pos < len) {
    while (pos < len && _isSpaceCode(text.charCodeAt(pos))) {
      pos++;
    }
    if (pos >= len) {
      break;
    }
    const runStart = pos;
    let runEnd = pos;
    while (runEnd < len && !_isSpaceCode(text.charCodeAt(runEnd))) {
      runEnd++;
    }
    let at = _indexOfAt(text, runStart, runEnd);
    if (at >= 0) {
      let lastBoundary = -1;
      for (let k = runEnd; k > runStart; k--) {
        if (_isBoundary(text, k)) {
          lastBoundary = k;
          break;
        }
      }
      let atomStart = runStart;
      while (lastBoundary >= 0 && at >= 0) {
        if (at > atomStart && runEnd > at + 1 && lastBoundary > at + 1) {
          for (let start = atomStart; start < at; start++) {
            if (_isBoundary(text, start)) {
              if (start > runStart) {
                return start;
              }
              let padded = runStart;
              while (padded > 0 && _isSpaceCode(text.charCodeAt(padded - 1))) {
                padded--;
              }
              return padded;
            }
          }
        }
        atomStart = at + 1;
        at = _indexOfAt(text, atomStart, runEnd);
      }
    }
    pos = runEnd;
  }
  return -1;
}
function _recoverAddrSpec(data) {
  data.address = _collapseAtSpacing(data.address);
  if (!HAS_WHITESPACE.test(data.address)) {
    return;
  }
  let address;
  let rest;
  const quoted = data.address.match(QUOTED_LOCAL_ADDR);
  if (quoted) {
    if (!quoted[2]) {
      return;
    }
    address = quoted[1];
    rest = [quoted[2]];
  } else {
    if (data.address.indexOf('"') >= 0) {
      return;
    }
    const parts = data.address.split(/\s+/);
    let addrIndex = parts.findIndex(_isAddrSpec);
    if (addrIndex < 0) {
      addrIndex = parts.findIndex((part) => LOOSE_ADDR_SPEC.test(part));
    }
    if (addrIndex < 0) {
      return;
    }
    address = parts.splice(addrIndex, 1)[0];
    rest = parts;
  }
  data.address = address;
  data.text = [data.text].concat(rest).filter((part) => part).join(" ");
}
function _stripAddressComments(address) {
  const comments = [];
  let result = "";
  let comment = "";
  let depth = 0;
  let closer = "";
  let lastChar = "";
  let pendingSpace = false;
  let firstChar = "";
  let quoteSeen = false;
  let routeEnd = -1;
  for (let i = 0, len = address.length; i < len; i++) {
    const chr = address.charAt(i);
    if (depth) {
      if (chr === "\\" && i < len - 1) {
        comment += address.charAt(++i);
      } else if (chr === "(") {
        depth++;
        comment += chr;
      } else if (chr === ")" && !--depth) {
        comments.push(comment.trim());
        comment = "";
        pendingSpace = lastChar !== "@";
      } else {
        comment += chr;
      }
      continue;
    }
    if (pendingSpace && chr !== "(") {
      pendingSpace = false;
      if (chr !== "@" && chr !== "<" && !_isSpaceCode(address.charCodeAt(i))) {
        result += " ";
        lastChar = " ";
      }
    }
    if (closer) {
      if (chr === "\\" && closer === '"' && i < len - 1) {
        result += chr + address.charAt(++i);
        lastChar = address.charAt(i);
        continue;
      }
      if (chr === closer) {
        closer = "";
      }
    } else if (chr === '"') {
      closer = '"';
      quoteSeen = true;
    } else if (chr === ":" && routeEnd < 0 && firstChar === "@" && !quoteSeen) {
      routeEnd = result.length + 1;
    } else if (chr === "[") {
      closer = "]";
    } else if (chr === "(") {
      depth = 1;
      continue;
    } else if (chr === "<") {
      result = "";
      lastChar = "";
      comments.length = 0;
      firstChar = "";
      quoteSeen = false;
      routeEnd = -1;
      continue;
    }
    result += chr;
    lastChar = chr;
    if (!firstChar && !_isSpaceCode(address.charCodeAt(i))) {
      firstChar = chr;
    }
  }
  if (routeEnd >= 0 && result.indexOf("@", routeEnd) >= 0) {
    result = result.slice(routeEnd);
  }
  if (depth) {
    comments.push(comment.trim());
  }
  return { address: result.trim(), comments: comments.filter((text) => text) };
}
function _collectAddressParts(tokens, from, to) {
  let state = "text";
  const data = {
    address: [],
    comment: [],
    text: [],
    textWasQuoted: [],
    quotedLocalAt: []
  };
  let insideQuotes = false;
  let lastTextPureQuoted = false;
  const lastChars = { address: "", comment: "", text: "" };
  for (let i = from; i < to; i++) {
    const value = tokens.value(i);
    const prevOperator = i > from ? tokens.operatorAt(i - 1) : "";
    const prevNoBreak = i > from && tokens.noBreak(i - 1);
    if (tokens.isOperator(i)) {
      switch (value) {
        case "<":
          state = "address";
          insideQuotes = false;
          break;
        case "(":
          state = "comment";
          insideQuotes = false;
          break;
        case '"':
          insideQuotes = !insideQuotes;
          state = "text";
          break;
        default:
          state = "text";
          insideQuotes = false;
          break;
      }
    } else {
      const opensAfterEmptyQuotedString = prevOperator === '"' && prevNoBreak && i > from + 1 && tokens.operatorAt(i - 2) === '"';
      const parts = data[state];
      const joins = prevNoBreak && parts.length && (prevOperator !== ")" || lastChars[state] === "@" || value.charAt(0) === "@");
      if (joins) {
        const last = data[state].length - 1;
        if (state === "text" && !insideQuotes) {
          if (lastTextPureQuoted && value.charAt(0) === "@") {
            data.quotedLocalAt[last] = data.text[last].length;
          }
          lastTextPureQuoted = false;
        }
        data[state][last] += value;
        lastChars[state] = value.charAt(value.length - 1);
        if (state === "text" && insideQuotes) {
          data.textWasQuoted[last] = true;
        }
      } else {
        data[state].push(value);
        lastChars[state] = value.charAt(value.length - 1);
        if (state === "text") {
          data.textWasQuoted.push(insideQuotes || opensAfterEmptyQuotedString);
          data.quotedLocalAt.push(opensAfterEmptyQuotedString && value.charAt(0) === "@" ? 0 : -1);
          lastTextPureQuoted = insideQuotes;
        }
      }
    }
  }
  let textFromComment = false;
  if (!data.text.length && data.comment.length) {
    data.text = data.comment;
    data.comment = [];
    textFromComment = true;
  }
  return { data, textFromComment };
}
function _groupName(tokens, from, to) {
  return _collectAddressParts(tokens, from, to).data.text.join(" ");
}
function _handleAddress(tokens, from, to) {
  const collected = _collectAddressParts(tokens, from, to);
  const data = collected.data;
  let textFromComment = collected.textFromComment;
  const addressComments = [];
  const addressParts = [];
  for (const part of data.address) {
    const stripped = _stripAddressComments(part);
    for (const comment of stripped.comments) {
      addressComments.push(comment);
    }
    if (stripped.address) {
      addressParts.push(stripped.address);
    }
  }
  data.address = addressParts;
  if (!data.address.length && data.text.length && !textFromComment) {
    const candidates = data.text.map((part) => _collapseAtSpacing(part));
    for (let i = 0; i < data.text.length; i++) {
      const local = data.quotedLocalAt[i];
      const quotedLocal = data.textWasQuoted[i] && local >= 0 && QUOTED_LOCAL_DOMAIN.test(data.text[i].slice(local)) ? _quoteLocalPart(data.text[i]) : "";
      if (quotedLocal || !data.textWasQuoted[i] && _isAddrSpec(candidates[i])) {
        data.address = [quotedLocal || candidates[i]];
        data.text.splice(i, 1);
        data.textWasQuoted.splice(i, 1);
        data.quotedLocalAt.splice(i, 1);
        break;
      }
    }
    if (!data.address.length) {
      let extracted = false;
      for (let i = 0; i < data.text.length; i++) {
        if (!data.textWasQuoted[i]) {
          const part = candidates[i];
          let remainder = data.text[i];
          const at = _looseAddressStart(part);
          if (at >= 0) {
            LOOSE_TEXT_ADDR.lastIndex = at;
            const match = LOOSE_TEXT_ADDR.exec(part);
            if (match) {
              data.address = [match[0].trim()];
              extracted = true;
              remainder = part.slice(0, at) + " " + part.slice(at + match[0].length);
            }
          }
          data.text[i] = remainder.trim();
          if (extracted) {
            break;
          }
        }
      }
    }
  }
  if (!data.text.length && data.comment.length) {
    data.text = data.comment;
    data.comment = [];
  }
  if (data.address.length > 1) {
    data.text = data.text.concat(data.address.splice(1));
  }
  const addressFromQuotedText = !data.address.length && data.textWasQuoted.some((wasQuoted) => wasQuoted);
  data.text = data.text.join(" ");
  data.address = data.address.join(" ");
  if (addressFromQuotedText && data.text.indexOf("@") >= 0) {
    data.address = _quoteLocalPart(_joinAtSpacing(data.text, _domainAt(data.text)));
    data.text = "";
  }
  _recoverAddrSpec(data);
  if (!data.text && addressComments.length) {
    data.text = addressComments.join(" ");
    textFromComment = true;
  }
  const address = {
    address: data.address || (textFromComment ? "" : data.text) || "",
    name: data.text || data.address || ""
  };
  if (address.address === address.name) {
    if (/@/.test(address.address || "")) {
      address.name = "";
    } else {
      address.address = "";
    }
  }
  return address;
}
var Tokenizer = class {
  constructor(str) {
    this.str = (str || "").toString();
    this.operatorCurrent = "";
    this.operatorExpecting = "";
    this.node = -1;
    this.escaped = false;
    this.inDomainLiteral = false;
    this.afterAt = false;
    this.inGroup = false;
    this.innerQuoted = false;
    this.innerComment = 0;
    this.innerLiteral = false;
    this.innerEscaped = false;
    this.list = new TokenList(this.str);
    this.operators = {
      '"': '"',
      "(": ")",
      "<": ">",
      ",": "",
      // A group is read in the same pass as the rest of the list, so its ':' only marks
      // where the name ends and its members are tokenized like any other address
      ":": "",
      // Semicolons are not a legal delimiter per the RFC2822 grammar other
      // than for terminating a group, but they are also not valid for any
      // other use in this context.  Given that some mail clients have
      // historically allowed the semicolon as a delimiter equivalent to the
      // comma in their UI, it makes sense to treat them the same as a comma
      // when used outside of a group.
      ";": ""
    };
  }
  /**
   * Tokenizes the original input string
   *
   * @return An array of operator|text tokens
   */
  tokenize() {
    const str = this.str;
    const len = str.length;
    for (let i = 0; i < len; i++) {
      this.checkChar(str.charAt(i), i);
    }
    this._closeText(len);
    const list = this.list;
    const slots = list.slots;
    let kept = 0;
    for (let i = 0, count = list.length; i < count; i++) {
      const kind = slots[i * 3];
      let start = slots[i * 3 + 1];
      let end = slots[i * 3 + 2];
      if (kind & TOKEN_DIRTY) {
        const value = this._cleanValue(start, end, kind).trim();
        if (!value) {
          continue;
        }
        list.cleaned.set(kept, value);
      } else if (!(kind & TOKEN_OPERATOR)) {
        while (start < end && _isSpaceCode(str.charCodeAt(start))) {
          start++;
        }
        while (end > start && _isSpaceCode(str.charCodeAt(end - 1))) {
          end--;
        }
        if (start === end) {
          continue;
        }
      }
      slots[kept * 3] = kind;
      slots[kept * 3 + 1] = start;
      slots[kept * 3 + 2] = end;
      kept++;
    }
    list.length = kept;
    return list;
  }
  /**
   * Ends the text run being collected, if there is one
   *
   * @param end Offset just past its last character
   */
  _closeText(end) {
    if (this.node >= 0) {
      this.list.slots[this.node * 3 + 2] = end;
      this.node = -1;
    }
  }
  /**
   * Rebuilds the value of a text run that is no plain slice of the field, applying the
   * rules checkChar collects characters by: an escaping backslash is dropped, a line break
   * reads as a space and any other control character is left out
   *
   * @param start Offset of the first character of the run
   * @param end Offset just past its last character
   * @param kind Kind and flags of the run
   * @return Value of the run
   */
  _cleanValue(start, end, kind) {
    const str = this.str;
    const escapes = (kind & TOKEN_ESCAPES) !== 0;
    let escaped = (kind & TOKEN_STARTS_ESCAPED) !== 0;
    let value = "";
    for (let i = start; i < end; i++) {
      const chr = str.charAt(i);
      if (escapes && !escaped && chr === "\\") {
        escaped = true;
        continue;
      }
      escaped = false;
      if (chr === "\n") {
        value += " ";
      } else if (chr.charCodeAt(0) >= 33 || chr === " " || chr === "	") {
        value += chr;
      }
    }
    return value;
  }
  /**
   * Checks if a character is an operator or text and acts accordingly
   *
   * @param chr Character from the address field
   * @param i Offset of the character in the field
   */
  checkChar(chr, i) {
    if (!this.escaped && !this.operatorExpecting) {
      if (!this.inDomainLiteral && chr === "[" && this.afterAt) {
        this.inDomainLiteral = true;
      } else if (this.inDomainLiteral && (chr === "]" || chr === "," || chr === ";")) {
        this.inDomainLiteral = false;
      }
    }
    let nested = false;
    if (this.operatorExpecting === ">") {
      nested = this._trackInner(chr);
      if (!nested && chr === ";" && this.inGroup) {
        this._closeText(i);
        this.operatorExpecting = "";
        this._resetInner();
      }
    } else if (this.operatorExpecting === ")" && !this.escaped) {
      if (chr === "(") {
        this.innerComment++;
      } else if (chr === ")" && this.innerComment) {
        this.innerComment--;
        nested = true;
      }
    }
    if (this.escaped) {
    } else if (chr === this.operatorExpecting && !nested) {
      const nextChr = this.str.charAt(i + 1);
      this._closeText(i);
      this.list.push(nextChr && ![" ", "	", "\r", "\n", ",", ";"].includes(nextChr) ? TOKEN_OPERATOR | TOKEN_NO_BREAK : TOKEN_OPERATOR, i, i + 1);
      if (chr !== ")") {
        this.afterAt = false;
      }
      this.operatorExpecting = "";
      this.escaped = false;
      this._resetInner();
      return;
    } else if (!this.operatorExpecting && !(this.inDomainLiteral && chr === ":") && chr in this.operators) {
      this._closeText(i);
      this.list.push(TOKEN_OPERATOR, i, i + 1);
      if (chr === ":") {
        this.inGroup = true;
      } else if (chr === ";") {
        this.inGroup = false;
      }
      if (chr !== "(") {
        this.afterAt = false;
      }
      this.operatorExpecting = this.operators[chr];
      this.escaped = false;
      this._resetInner();
      return;
    } else if (['"', "'", ")"].includes(this.operatorExpecting) && chr === "\\") {
      this.escaped = true;
      if (this.node >= 0) {
        this.list.slots[this.node * 3] |= TOKEN_DIRTY;
      }
      return;
    }
    if (this.node < 0) {
      this.node = this.list.push((this.operatorExpecting === '"' || this.operatorExpecting === ")" ? TOKEN_ESCAPES : 0) | (this.escaped ? TOKEN_STARTS_ESCAPED : 0), i, i);
    }
    if (chr === "\n") {
      chr = " ";
      this.list.slots[this.node * 3] |= TOKEN_DIRTY;
    }
    if (chr.charCodeAt(0) >= 33 || chr === " " || chr === "	") {
      if (!this.operatorExpecting && chr !== " " && chr !== "	") {
        this.afterAt = chr === "@";
      }
    } else {
      this.list.slots[this.node * 3] |= TOKEN_DIRTY;
    }
    this.escaped = false;
  }
  /**
   * Tracks the quoted strings, comments and domain literals inside an angle-addr, which its
   * closer must not be read from. A backslash escapes the next character inside a quoted
   * string and a comment. A domain literal opens right after an "@" and ends at the "]".
   * dtext holds the list separators as well, and inside the brackets they never split the
   * list anyway.
   *
   * @param chr Character from the address field
   * @return true while the character sits inside one of them, the one that closes it included
   */
  _trackInner(chr) {
    if (this.innerEscaped) {
      this.innerEscaped = false;
      return true;
    }
    if (this.innerQuoted) {
      if (chr === "\\") {
        this.innerEscaped = true;
      } else if (chr === '"') {
        this.innerQuoted = false;
      }
      return true;
    }
    if (this.innerComment) {
      if (chr === "\\") {
        this.innerEscaped = true;
      } else if (chr === "(") {
        this.innerComment++;
      } else if (chr === ")") {
        this.innerComment--;
      }
      return true;
    }
    if (this.innerLiteral) {
      if (chr === "]") {
        this.innerLiteral = false;
      }
      return true;
    }
    if (chr === '"') {
      this.innerQuoted = true;
      return true;
    }
    if (chr === "(") {
      this.innerComment = 1;
      return true;
    }
    if (chr === "[" && this.afterAt) {
      this.innerLiteral = true;
      return true;
    }
    if (!_isSpaceCode(chr.charCodeAt(0))) {
      this.afterAt = chr === "@";
    }
    return false;
  }
  /**
   * Forgets the nesting collected for the operator that just opened or ended
   */
  _resetInner() {
    this.innerQuoted = false;
    this.innerComment = 0;
    this.innerLiteral = false;
    this.innerEscaped = false;
  }
};
function _mergeNameFragments(list) {
  const merged = [];
  for (let i = list.length - 1; i >= 0; i--) {
    const current = list[i];
    const next = merged.length ? merged[merged.length - 1] : null;
    if (next && current.address === "" && current.name && !current.group && next.address && next.name) {
      next.name = current.name + ", " + next.name;
    } else {
      merged.push(current);
    }
  }
  return merged.reverse();
}
function _parseAddressList(str) {
  const tokens = new Tokenizer(str).tokenize();
  const parsedAddresses = [];
  let group = null;
  let members = [];
  let from = 0;
  for (let i = 0, len = tokens.length; i <= len; i++) {
    const operator = i < len ? tokens.operatorAt(i) : "";
    if (i < len && operator !== "," && operator !== ";" && operator !== ":") {
      continue;
    }
    if (operator === ":") {
      if (!group) {
        group = { name: _groupName(tokens, from, i), group: [] };
        members = [];
      }
      from = i + 1;
      continue;
    }
    if (i > from) {
      const address = _handleAddress(tokens, from, i);
      if (group) {
        members.push(address);
      } else {
        parsedAddresses.push(address);
      }
    }
    from = i + 1;
    if (group && (operator === ";" || i === len)) {
      group.group = _mergeNameFragments(members);
      parsedAddresses.push(group);
      group = null;
    }
  }
  return _mergeNameFragments(parsedAddresses);
}
function addressparser(str, options) {
  const parsedAddresses = _parseAddressList(str);
  if (options?.flatten) {
    const flatAddresses = [];
    const walkAddressList = (list) => {
      list.forEach((entry) => {
        if (entry.group) {
          return walkAddressList(entry.group);
        }
        flatAddresses.push(entry);
      });
    };
    walkAddressList(parsedAddresses);
    return flatAddresses;
  }
  return parsedAddresses;
}
var addressparser_default = addressparser;

// node_modules/nodemailer/dist/esm/mime-node/last-newline.js
import { Transform as Transform3 } from "node:stream";
var LastNewline = class extends Transform3 {
  constructor() {
    super();
    this.lastByte = false;
  }
  /** @internal */
  _transform(chunk, encoding, done) {
    if (chunk.length) {
      this.lastByte = chunk[chunk.length - 1];
    }
    this.push(chunk);
    done();
  }
  /** @internal */
  _flush(done) {
    if (this.lastByte === 10) {
      return done();
    }
    if (this.lastByte === 13) {
      this.push(Buffer.from("\n"));
      return done();
    }
    this.push(Buffer.from("\r\n"));
    return done();
  }
};

// node_modules/nodemailer/dist/esm/mime-node/le-windows.js
import { Transform as Transform4 } from "node:stream";
var LeWindows = class extends Transform4 {
  constructor(options) {
    super(options);
    this.lastByte = false;
  }
  /**
   * Escapes dots
   * @internal
   */
  _transform(chunk, encoding, done) {
    let buf;
    let lastPos = 0;
    for (let i = 0, len = chunk.length; i < len; i++) {
      if (chunk[i] === 10) {
        if (i && chunk[i - 1] !== 13 || !i && this.lastByte !== 13) {
          if (i > lastPos) {
            buf = chunk.slice(lastPos, i);
            this.push(buf);
          }
          this.push(Buffer.from("\r\n"));
          lastPos = i + 1;
        }
      }
    }
    if (lastPos && lastPos < chunk.length) {
      buf = chunk.slice(lastPos);
      this.push(buf);
    } else if (!lastPos) {
      this.push(chunk);
    }
    this.lastByte = chunk[chunk.length - 1];
    done();
  }
};

// node_modules/nodemailer/dist/esm/mime-node/le-unix.js
import { Transform as Transform5 } from "node:stream";
var LeUnix = class extends Transform5 {
  constructor(options) {
    super(options);
  }
  /**
   * Escapes dots
   * @internal
   */
  _transform(chunk, encoding, done) {
    let buf;
    let lastPos = 0;
    for (let i = 0, len = chunk.length; i < len; i++) {
      if (chunk[i] === 13) {
        buf = chunk.slice(lastPos, i);
        lastPos = i + 1;
        this.push(buf);
      }
    }
    if (lastPos && lastPos < chunk.length) {
      buf = chunk.slice(lastPos);
      this.push(buf);
    } else if (!lastPos) {
      this.push(chunk);
    }
    done();
  }
};

// node_modules/nodemailer/dist/esm/mime-node/index.js
var FORMATTED_HEADERS = ["From", "Sender", "To", "Cc", "Bcc", "Reply-To", "Date", "References"];
var ATEXT = "[A-Za-z0-9!#$%&'*+\\-/=?^_`{|}~\\x80-\\uFFFF]";
var DOT_ATOM = new RegExp("^" + ATEXT + "+(?:\\." + ATEXT + "+)*$");
var QUOTED_STRING = /^"(?:[^"\\]|\\[\s\S])*"$/;
var PLAIN_ADDRESS = /^[^\s"(),:;<>@[\\\]]+@[^\s"(),:;<>@[\\\]]+$/;
var DOMAIN_LITERAL_TAIL2 = /@(\[[^[\]\\]*\])$/;
function stripWhitespaceInAngleBrackets(value) {
  let result = "";
  let pos = 0;
  for (; ; ) {
    const open = value.indexOf("<", pos);
    if (open < 0) {
      break;
    }
    const close = value.indexOf(">", open + 1);
    if (close < 0) {
      break;
    }
    result += value.slice(pos, open) + value.slice(open, close + 1).replace(/\s/g, "");
    pos = close + 1;
  }
  return result + value.slice(pos);
}
var URL_PARSER_UNSAFE = /[/\\?#%\x00-\x20\x7F]/;
var MAX_DOMAIN_LENGTH = 253;
var MAX_LABEL_LENGTH = 63;
var PIPELINE_NOOP = () => false;
function abortedError() {
  const err = new Error("Message stream was closed before the message was generated");
  err.code = ESTREAM;
  return err;
}
function exceedsDomainLimits(domain) {
  let total = 0;
  let label = 0;
  for (const char of domain) {
    total++;
    if (char === "." || char === "\u3002" || char === "\uFF0E" || char === "\uFF61") {
      label = 0;
    } else if (++label > MAX_LABEL_LENGTH) {
      return true;
    }
  }
  return total > MAX_DOMAIN_LENGTH;
}
function normalizeDomain(domain, toUnicode2) {
  if (typeof urlModule.domainToASCII === "function" && typeof urlModule.domainToUnicode === "function" && !URL_PARSER_UNSAFE.test(domain)) {
    const ascii = urlModule.domainToASCII(domain);
    const mapped = ascii && toUnicode2 ? urlModule.domainToUnicode(ascii) : ascii;
    if (mapped) {
      return mapped;
    }
  }
  if (exceedsDomainLimits(domain)) {
    return domain;
  }
  return toUnicode2 ? toUnicode(domain) : toASCII(domain);
}
function _stripBoundaryControls(value) {
  return value.replace(/[\x00-\x1f\x7f]+/g, "");
}
var MimeNode = class _MimeNode {
  constructor(contentType, options) {
    this.nodeCounter = 0;
    options = options || {};
    this.baseBoundary = _stripBoundaryControls(options.baseBoundary || crypto2.randomBytes(8).toString("hex"));
    this.boundaryPrefix = _stripBoundaryControls(options.boundaryPrefix || "--_NmP");
    this.disableFileAccess = !!options.disableFileAccess;
    this.disableUrlAccess = !!options.disableUrlAccess;
    this.normalizeHeaderKey = options.normalizeHeaderKey;
    this.date = options.parentNode ? null : /* @__PURE__ */ new Date();
    this.rootNode = options.rootNode || this;
    this.keepBcc = !!options.keepBcc;
    if (options.filename) {
      this.filename = options.filename;
      if (!contentType) {
        contentType = detectMimeType2(this.filename.split(".").pop());
      }
    }
    this.textEncoding = (options.textEncoding || "").toString().trim().charAt(0).toUpperCase();
    this.parentNode = options.parentNode;
    this.hostname = options.hostname;
    this.newline = options.newline;
    this.childNodes = [];
    this._nodeId = ++this.rootNode.nodeCounter;
    this._headers = [];
    this._isPlainText = false;
    this._hasLongLines = false;
    this._envelope = false;
    this._raw = false;
    this._transforms = [];
    this._processFuncs = [];
    if (contentType) {
      this.setHeader("Content-Type", contentType);
    }
  }
  /////// PUBLIC METHODS
  /**
   * Creates and appends a child node.Arguments provided are passed to MimeNode constructor
   *
   * @param [contentType] Optional content type
   * @param [options] Optional options object
   * @return Created node object
   */
  createChild(contentType, options) {
    if (!options && typeof contentType === "object") {
      options = contentType;
      contentType = void 0;
    }
    const node = new _MimeNode(contentType, options);
    this.appendChild(node);
    return node;
  }
  /**
   * Appends an existing node to the mime tree. Removes the node from an existing
   * tree if needed
   *
   * @param childNode node to be appended
   * @return Appended node object
   */
  appendChild(childNode) {
    if (childNode.parentNode && childNode.parentNode !== this) {
      childNode.remove();
    }
    if (childNode.rootNode !== this.rootNode) {
      childNode.rootNode = this.rootNode;
      childNode._nodeId = ++this.rootNode.nodeCounter;
    }
    childNode.parentNode = this;
    this.childNodes.push(childNode);
    return childNode;
  }
  /**
   * Replaces current node with another node
   *
   * @param node Replacement node
   * @return Replacement node
   */
  replace(node) {
    if (node === this) {
      return this;
    }
    this.parentNode.childNodes.forEach((childNode, i) => {
      if (childNode === this) {
        node.rootNode = this.rootNode;
        node.parentNode = this.parentNode;
        node._nodeId = this._nodeId;
        this.rootNode = this;
        this.parentNode = void 0;
        node.parentNode.childNodes[i] = node;
      }
    });
    return node;
  }
  /**
   * Removes current node from the mime tree
   *
   * @return removed node
   */
  remove() {
    if (!this.parentNode) {
      return this;
    }
    for (let i = this.parentNode.childNodes.length - 1; i >= 0; i--) {
      if (this.parentNode.childNodes[i] === this) {
        this.parentNode.childNodes.splice(i, 1);
        this.parentNode = void 0;
        this.rootNode = this;
        return this;
      }
    }
  }
  /**
   * Sets a header value. If the value for selected key exists, it is overwritten.
   * You can set multiple values as well by using [{key:'', value:''}] or
   * {key: 'value'} as the first argument.
   *
   * @param key Header key or a list of key value pairs
   * @param value Header value
   * @return current node
   */
  setHeader(key, value) {
    let added = false;
    if (!value && key && typeof key === "object") {
      if (key.key && "value" in key) {
        this.setHeader(key.key, key.value);
      } else if (Array.isArray(key)) {
        key.forEach((i) => {
          this.setHeader(i.key, i.value);
        });
      } else {
        Object.keys(key).forEach((i) => {
          this.setHeader(i, key[i]);
        });
      }
      return this;
    }
    key = this._normalizeHeaderKey(key);
    const headerValue = {
      key,
      value
    };
    for (let i = 0, len = this._headers.length; i < len; i++) {
      if (this._headers[i].key === key) {
        if (!added) {
          this._headers[i] = headerValue;
          added = true;
        } else {
          this._headers.splice(i, 1);
          i--;
          len--;
        }
      }
    }
    if (!added) {
      this._headers.push(headerValue);
    }
    return this;
  }
  /**
   * Adds a header value. If the value for selected key exists, the value is appended
   * as a new field and old one is not touched.
   * You can set multiple values as well by using [{key:'', value:''}] or
   * {key: 'value'} as the first argument.
   *
   * @param key Header key or a list of key value pairs
   * @param value Header value
   * @return current node
   */
  addHeader(key, value) {
    if (!value && key && typeof key === "object") {
      if (key.key && key.value) {
        this.addHeader(key.key, key.value);
      } else if (Array.isArray(key)) {
        key.forEach((i) => {
          this.addHeader(i.key, i.value);
        });
      } else {
        Object.keys(key).forEach((i) => {
          this.addHeader(i, key[i]);
        });
      }
      return this;
    } else if (Array.isArray(value)) {
      value.forEach((val) => {
        this.addHeader(key, val);
      });
      return this;
    }
    this._headers.push({
      key: this._normalizeHeaderKey(key),
      value
    });
    return this;
  }
  /**
   * Retrieves the first mathcing value of a selected key
   *
   * @param key Key to search for
   * @retun Value for the key
   */
  getHeader(key) {
    key = this._normalizeHeaderKey(key);
    for (let i = 0, len = this._headers.length; i < len; i++) {
      if (this._headers[i].key === key) {
        return this._headers[i].value;
      }
    }
  }
  /**
   * Sets body content for current node. If the value is a string, charset is added automatically
   * to Content-Type (if it is text/*). If the value is a Buffer, you need to specify
   * the charset yourself
   *
   * @param content Body content
   * @return current node
   */
  setContent(content) {
    this.content = content;
    if (typeof this.content.pipe === "function") {
      recordStreamErrors(this.content);
    } else if (typeof this.content === "string") {
      this._isPlainText = isPlainText(this.content);
      if (this._isPlainText && hasLongerLines(this.content, 76)) {
        this._hasLongLines = true;
      }
    }
    return this;
  }
  build(callback) {
    let promise;
    if (!callback) {
      promise = new Promise((resolve3, reject) => {
        callback = callbackPromise(resolve3, reject);
      });
    }
    const done = callback;
    const stream = this.createReadStream();
    const buf = [];
    let buflen = 0;
    let returned = false;
    stream.on("readable", () => {
      let chunk;
      while ((chunk = stream.read()) !== null) {
        buf.push(chunk);
        buflen += chunk.length;
      }
    });
    stream.once("error", (err) => {
      if (returned) {
        return;
      }
      returned = true;
      return done(err);
    });
    stream.once("end", (chunk) => {
      if (returned) {
        return;
      }
      returned = true;
      if (chunk && chunk.length) {
        buf.push(chunk);
        buflen += chunk.length;
      }
      return done(null, Buffer.concat(buf, buflen));
    });
    return promise;
  }
  getTransferEncoding() {
    let transferEncoding = false;
    const contentType = (this.getHeader("Content-Type") || "").toString().toLowerCase().trim();
    if (this.content) {
      transferEncoding = (this.getHeader("Content-Transfer-Encoding") || "").toString().toLowerCase().trim();
      if (!transferEncoding || !["base64", "quoted-printable"].includes(transferEncoding)) {
        if (/^text\//i.test(contentType)) {
          if (this._isPlainText && !this._hasLongLines) {
            transferEncoding = "7bit";
          } else if (typeof this.content === "string" || this.content instanceof Buffer) {
            transferEncoding = this._getTextEncoding(this.content) === "Q" ? "quoted-printable" : "base64";
          } else {
            transferEncoding = this.textEncoding === "B" ? "base64" : "quoted-printable";
          }
        } else if (!/^(multipart|message)\//i.test(contentType)) {
          transferEncoding = transferEncoding || "base64";
        }
      }
    }
    return transferEncoding;
  }
  /**
   * Builds the header block for the mime node. Append \r\n\r\n before writing the content
   *
   * @returns Headers
   */
  buildHeaders() {
    const transferEncoding = this.getTransferEncoding();
    const headers = [];
    if (transferEncoding) {
      this.setHeader("Content-Transfer-Encoding", transferEncoding);
    }
    if (this.filename && !this.getHeader("Content-Disposition")) {
      this.setHeader("Content-Disposition", "attachment");
    }
    if (this.rootNode === this) {
      if (!this.getHeader("Date")) {
        this.setHeader("Date", this.date.toUTCString().replace(/GMT/, "+0000"));
      }
      this.messageId();
      if (!this.getHeader("MIME-Version")) {
        this.setHeader("MIME-Version", "1.0");
      }
      for (let i = this._headers.length - 2; i >= 0; i--) {
        const header = this._headers[i];
        if (header.key === "Content-Type") {
          this._headers.splice(i, 1);
          this._headers.push(header);
        }
      }
    }
    this._headers.forEach((header) => {
      let key = header.key;
      let value = header.value;
      let structured;
      let param;
      const options = {};
      const formattedHeaders = FORMATTED_HEADERS;
      if (value && typeof value === "object" && !formattedHeaders.includes(key)) {
        copyOwnKeys(options, value, (optionKey) => optionKey === "value");
        value = (value.value || "").toString();
        if (!value.trim()) {
          return;
        }
      }
      if (options.prepared) {
        if (options.foldLines) {
          headers.push(foldLines(key + ": " + value));
        } else {
          headers.push(key + ": " + value);
        }
        return;
      }
      switch (header.key) {
        // The comments of a MIME header are not part of its value and are dropped, so a
        // caller supplied 'boundary=b (comment)' is the boundary b it names, and the
        // header goes out without the comment
        case "Content-Disposition":
          structured = parseHeaderValue(value, { stripComments: true });
          if (this.filename) {
            structured.params.filename = this.filename;
          }
          value = buildHeaderValue(structured);
          break;
        case "Content-Type":
          structured = parseHeaderValue(value, { stripComments: true });
          structured.value = (structured.value || "").toString().replace(/[\x00-\x1f\x7f]/g, "");
          this._handleContentType(structured);
          if (structured.value.match(/^text\/plain\b/) && typeof this.content === "string" && /[\u0080-\uFFFF]/.test(this.content)) {
            structured.params.charset = "utf-8";
          }
          if (this.filename) {
            for (const paramKey of Object.keys(structured.params)) {
              if (/^name(\*|$)/i.test(paramKey)) {
                delete structured.params[paramKey];
              }
            }
          }
          value = buildHeaderValue(structured);
          if (this.filename) {
            param = /[\x00-\x1f\x7f]/.test(this.filename) ? encodeWord(this.filename, this._getTextEncoding(this.filename), 52) : this._encodeWords(this.filename);
            if (param !== this.filename || /[\s'"\\;:/=(),<>@[\]?]|^-/.test(param)) {
              param = JSON.stringify(param);
            }
            value += "; name=" + param;
          }
          break;
        case "Bcc":
          if (!this.keepBcc) {
            return;
          }
          break;
      }
      value = this.encodeHeaderValue(key, value);
      if (!(value || "").toString().trim()) {
        return;
      }
      if (typeof this.normalizeHeaderKey === "function") {
        const normalized2 = this.normalizeHeaderKey(key, value);
        const cleaned = typeof normalized2 === "string" ? normalized2.replace(/[\x00-\x1f\x7f]/g, "") : "";
        if (cleaned) {
          key = cleaned;
        }
      }
      headers.push(foldLines(key + ": " + value, 76));
    });
    return headers.join("\r\n");
  }
  /**
   * Streams the rfc2822 message from the current node. If this is a root node,
   * mandatory header fields are set if missing (Date, Message-Id, MIME-Version)
   *
   * @return Compiled message
   */
  createReadStream(options) {
    options = options || {};
    const stream = new PassThrough2(options);
    this.stream(stream, options, (err) => {
      if (err) {
        stream.destroy(err);
        return;
      }
      stream.end();
    });
    stream.once("close", () => {
      if (!stream.writableFinished) {
        this._destroyContentStreams();
      }
    });
    const stages = [stream];
    for (const transform of this._transforms) {
      stages.push(typeof transform === "function" ? transform() : transform);
    }
    stages.push(new LastNewline());
    let outputStream = pipeline(stages, PIPELINE_NOOP);
    for (const processFunc of this._processFuncs) {
      const input = outputStream;
      outputStream = processFunc(input);
      if (outputStream !== input) {
        finished2(outputStream, (err) => {
          if (err) {
            input.destroy();
          }
        });
      }
    }
    if (this.newline) {
      const winbreak = ["win", "windows", "dos", "\r\n"].includes(this.newline.toString().toLowerCase());
      outputStream = pipeline(outputStream, winbreak ? new LeWindows() : new LeUnix(), PIPELINE_NOOP);
    }
    return outputStream;
  }
  /**
   * Appends a transform stream object to the transforms list. Final output
   * is passed through this stream before exposing
   *
   * @param transform Read-Write stream
   */
  transform(transform) {
    this._transforms.push(transform);
  }
  /**
   * Appends a post process function. The functon is run after transforms and
   * uses the following syntax
   *
   *   processFunc(input) -> outputStream
   *
   * @param processFunc Read-Write stream
   */
  processFunc(processFunc) {
    this._processFuncs.push(processFunc);
  }
  stream(outputStream, options, done) {
    const transferEncoding = this.getTransferEncoding();
    let activeStreams = [];
    let returned = false;
    const callback = (err) => {
      if (returned) {
        return;
      }
      returned = true;
      outputStream.removeListener("close", onOutputClose);
      done(err);
    };
    function onOutputClose() {
      for (const stream of activeStreams) {
        stream.destroy();
      }
      return callback(abortedError());
    }
    const readInto = (...streams) => {
      if (!activeStreams.length) {
        outputStream.once("close", onOutputClose);
      }
      activeStreams = streams;
    };
    const aborted = () => {
      if (outputStream.destroyed) {
        callback(abortedError());
        return true;
      }
      return false;
    };
    const finalize = () => {
      let childId = 0;
      const processChildNode = () => {
        if (aborted()) {
          return;
        }
        if (childId >= this.childNodes.length) {
          outputStream.write("\r\n--" + this.boundary + "--\r\n");
          return callback();
        }
        const child = this.childNodes[childId++];
        outputStream.write((childId > 1 ? "\r\n" : "") + "--" + this.boundary + "\r\n");
        child.stream(outputStream, options, (err) => {
          if (err) {
            return callback(err);
          }
          setImmediate(processChildNode);
        });
      };
      if (this.multipart) {
        setImmediate(processChildNode);
      } else {
        return callback();
      }
    };
    const sendContent = () => {
      if (aborted()) {
        return;
      }
      if (!this.content) {
        return setImmediate(finalize);
      }
      const createStream = () => {
        if (aborted()) {
          return;
        }
        const contentError = this._takeStreamContent(this.content);
        if (contentError) {
          return callback(contentError);
        }
        const localStream = this._getStream(this.content);
        if (["quoted-printable", "base64"].includes(transferEncoding)) {
          const contentStream = transferEncoding === "base64" ? new Encoder(options) : (
            // outside of text a lone CR or LF is data, encoding it keeps it from being
            // turned into a line break by a newline transform or the receiving side
            new Encoder2(Object.assign({}, options, { binary: !/^text\//i.test(this.contentType || "") }))
          );
          readInto(localStream, contentStream);
          contentStream.pipe(outputStream, {
            end: false
          });
          pipeline(localStream, contentStream, (err) => err && callback(err));
          finished2(contentStream, { writable: false }, (err) => err ? callback(err) : finalize());
        } else {
          readInto(localStream);
          localStream.pipe(outputStream, {
            end: false
          });
          finished2(localStream, { writable: false }, (err) => err ? callback(err) : finalize());
        }
      };
      if (this.content._resolve) {
        const sourceStream = this._getStream(this.content);
        readInto(sourceStream);
        resolveStream(sourceStream, (err, value) => {
          if (err) {
            return callback(err);
          }
          if (returned) {
            return;
          }
          this.content._resolve = false;
          this.content._resolvedValue = value;
          setImmediate(createStream);
        });
      } else {
        setImmediate(createStream);
      }
    };
    if (this._raw) {
      setImmediate(() => {
        if (aborted()) {
          return;
        }
        const rawError = this._takeStreamContent(this._raw);
        if (rawError) {
          return callback(rawError);
        }
        const raw = this._getStream(this._raw);
        readInto(raw);
        raw.pipe(outputStream, {
          end: false
        });
        finished2(raw, { writable: false }, (err) => err ? callback(err) : finalize());
      });
    } else {
      outputStream.write(this.buildHeaders() + "\r\n\r\n");
      setImmediate(sendContent);
    }
  }
  /**
   * Sets envelope to be used instead of the generated one
   *
   * @return SMTP envelope in the form of {from: 'from@example.com', to: ['to@example.com']}
   */
  setEnvelope(envelope) {
    let list;
    this._envelope = {
      from: false,
      to: []
    };
    if (envelope.from) {
      list = [];
      this._convertAddresses(this._parseEnvelopeAddresses(envelope.from), list);
      list = list.filter((address) => address && address.address);
      if (list.length && list[0]) {
        this._envelope.from = list[0].address;
      }
    }
    const seenRecipients = /* @__PURE__ */ new Set();
    const recipients = [];
    ["to", "cc", "bcc"].forEach((key) => {
      if (envelope[key]) {
        this._convertAddresses(this._parseEnvelopeAddresses(envelope[key]), recipients, seenRecipients);
      }
    });
    this._envelope.to = recipients.map((to) => to.address).filter((address) => address);
    const standardFields = ["to", "cc", "bcc", "from"];
    copyOwnKeys(this._envelope, envelope, (key) => standardFields.includes(key));
    return this;
  }
  /**
   * Generates and returns an object with parsed address fields
   *
   * @return Address object
   */
  getAddresses() {
    const addresses = {};
    const seenByKey = /* @__PURE__ */ new Map();
    this._headers.forEach((header) => {
      const key = header.key.toLowerCase();
      if (["from", "sender", "reply-to", "to", "cc", "bcc"].includes(key)) {
        if (!Array.isArray(addresses[key])) {
          addresses[key] = [];
          seenByKey.set(key, /* @__PURE__ */ new Set());
        }
        this._convertAddresses(this._parseAddresses(header.value), addresses[key], seenByKey.get(key));
      }
    });
    return addresses;
  }
  /**
   * Generates and returns SMTP envelope with the sender address and a list of recipients addresses
   *
   * @return SMTP envelope in the form of {from: 'from@example.com', to: ['to@example.com']}
   */
  getEnvelope() {
    if (this._envelope) {
      return this._envelope;
    }
    const envelope = {
      from: false,
      to: []
    };
    const seenRecipients = /* @__PURE__ */ new Set();
    const recipients = [];
    this._headers.forEach((header) => {
      const list = [];
      if (header.key === "From" || !envelope.from && ["Reply-To", "Sender"].includes(header.key)) {
        this._convertAddresses(this._parseAddresses(header.value), list);
        if (list.length && list[0]) {
          envelope.from = list[0].address;
        }
      } else if (["To", "Cc", "Bcc"].includes(header.key)) {
        this._convertAddresses(this._parseAddresses(header.value), recipients, seenRecipients);
      }
    });
    envelope.to = recipients.map((to) => to.address);
    return envelope;
  }
  /**
   * Returns Message-Id value. If it does not exist, then creates one
   *
   * @return Message-Id value
   */
  messageId() {
    let messageId = this.getHeader("Message-ID");
    if (!messageId) {
      messageId = this._generateMessageId();
      this.setHeader("Message-ID", messageId);
    }
    return messageId;
  }
  /**
   * Sets pregenerated content that will be used as the output of this node
   *
   * @param raw Raw MIME contents
   */
  setRaw(raw) {
    this._raw = raw;
    if (this._raw && typeof this._raw.pipe === "function") {
      recordStreamErrors(this._raw);
    }
    return this;
  }
  /////// PRIVATE METHODS
  /**
   * Checks an access policy flag for this node and every node above it. The flags are set
   * from the options the node was built with, and createChild only ever sees the options
   * the caller passed, so a child of a closed tree starts out open. Reading the answer off
   * the parent chain keeps it right whatever order the tree was assembled in.
   *
   * @param flag Either 'disableFileAccess' or 'disableUrlAccess'
   * @return true if this node or an ancestor closed that access
   * @internal
   */
  _accessDisabled(flag) {
    let node = this;
    while (node) {
      if (node[flag]) {
        return true;
      }
      node = node.parentNode;
    }
    return false;
  }
  /**
   * Destroys the content streams of this node and of every node below it
   *
   * @internal
   */
  _destroyContentStreams() {
    destroyStream(this.content);
    destroyStream(this._raw);
    for (const child of this.childNodes) {
      child._destroyContentStreams();
    }
  }
  /**
   * Checks that a content value can still be read before the node streams it. A stream is
   * refused once it errored, ended or was destroyed: piping it would either never finish or
   * produce an empty body without any error
   *
   * @param content Node content or raw value
   * @returns The error to stop with, or null when the content can be read
   * @internal
   */
  _takeStreamContent(content) {
    if (Object.prototype.toString.call(content) === "[object Error]") {
      return content;
    }
    if (!content || typeof content.pipe !== "function" || content._resolvedValue) {
      return null;
    }
    return unreadableStreamError(content);
  }
  /**
   * Detects and returns handle to a stream related with the content.
   *
   * @param content Node content
   * @returns Stream object
   * @internal
   */
  _getStream(content) {
    let contentStream;
    if (content._resolvedValue) {
      contentStream = new PassThrough2();
      setImmediate(() => {
        try {
          contentStream.end(content._resolvedValue);
        } catch (_err) {
          contentStream.emit("error", _err);
        }
      });
      return contentStream;
    }
    if (typeof content.pipe === "function") {
      return content;
    }
    if (content && typeof content.path === "string" && !content.href) {
      if (this._accessDisabled("disableFileAccess")) {
        contentStream = new PassThrough2();
        setImmediate(() => {
          const err = new Error("File access rejected for " + content.path);
          err.code = EFILEACCESS;
          contentStream.emit("error", err);
        });
        return contentStream;
      }
      return fs3.createReadStream(content.path);
    }
    if (content && typeof content.href === "string") {
      if (this._accessDisabled("disableUrlAccess")) {
        contentStream = new PassThrough2();
        setImmediate(() => {
          const err = new Error("Url access rejected for " + content.href);
          err.code = EURLACCESS;
          contentStream.emit("error", err);
        });
        return contentStream;
      }
      return fetch_default(content.href, { headers: content.httpHeaders, tls: content.tls });
    }
    contentStream = new PassThrough2();
    setImmediate(() => {
      try {
        contentStream.end(content || "");
      } catch (_err) {
        contentStream.emit("error", _err);
      }
    });
    return contentStream;
  }
  /**
   * Parses addresses. Takes in a single address or an array or an
   * array of address arrays (eg. To: [[first group], [second group],...])
   *
   * @param addresses Addresses to be parsed
   * @return An array of address objects
   * @internal
   */
  _parseAddresses(addresses) {
    const flattened = [];
    const seen = /* @__PURE__ */ new WeakSet();
    const stack = [];
    const enter = (list) => {
      if (!seen.has(list)) {
        seen.add(list);
        stack.push({ list, pos: 0 });
      }
    };
    enter(Array.isArray(addresses) ? addresses : [addresses]);
    while (stack.length) {
      const frame = stack[stack.length - 1];
      if (frame.pos >= frame.list.length) {
        stack.pop();
        continue;
      }
      const address = frame.list[frame.pos++];
      if (Array.isArray(address)) {
        enter(address);
        continue;
      }
      if (address && address.address) {
        const normalized2 = this._normalizeAddress(address.address);
        if (normalized2 === address.address && typeof address.name === "string") {
          flattened.push(address);
          continue;
        }
        const copy = copyOwnKeys({}, address);
        copy.address = normalized2;
        copy.name = address.name || "";
        flattened.push(copy);
        continue;
      }
      const parsed = this._normalizeParsedAddresses(addressparser_default(address));
      for (let i = 0; i < parsed.length; i++) {
        flattened.push(parsed[i]);
      }
    }
    return flattened;
  }
  /**
   * Normalizes the addresses of a freshly parsed address list, groups included.
   *
   * Everything this method returns carries a normalized address, whether it arrived as an
   * object or was parsed out of a header value. Without this the two shapes disagree, and
   * a consumer reading the parsed form back is handed the ambiguous
   * 'user@evil.com@good.com' that the header and the envelope no longer carry.
   *
   * @param parsed An array of address objects, as returned by addressparser
   * @return The same array, with every address normalized
   * @internal
   */
  _normalizeParsedAddresses(parsed) {
    parsed.forEach((entry) => {
      if (entry.address) {
        entry.address = this._normalizeAddress(entry.address);
      } else if (entry.group) {
        this._normalizeParsedAddresses(entry.group);
      }
    });
    return parsed;
  }
  /**
   * Parses the addresses of an explicitly set envelope.
   *
   * An envelope value is an addr-spec and never a display name, so a bare local username
   * such as 'root' is the address here. Header parsing has to read the same value as a
   * display name, as a value with no '@' in it can not be an addr-spec in a header.
   *
   * @param addresses Addresses to be parsed
   * @return An array of address objects
   * @internal
   */
  _parseEnvelopeAddresses(addresses) {
    return this._parseAddresses(addresses).map((entry) => {
      if (entry.address || entry.group || !entry.name || /[\s@]/.test(entry.name)) {
        return entry;
      }
      return { address: this._normalizeAddress(entry.name), name: "" };
    });
  }
  /**
   * Normalizes a header key, uses Camel-Case form, except for uppercase MIME-
   *
   * @param key Key to be normalized
   * @return key in Camel-Case form
   * @internal
   */
  _normalizeHeaderKey(key) {
    key = (key || "").toString().replace(/[\s\x00-\x20\x7f:]/g, "").toLowerCase().replace(/^X-SMTPAPI$|^(MIME|DKIM|ARC|BIMI)\b|^[a-z]|-(SPF|FBL|ID|MD5)$|-[a-z]/gi, (c) => c.toUpperCase()).replace(/^Content-Features$/i, "Content-features");
    return key;
  }
  /**
   * Checks if the content type is multipart and defines boundary if needed.
   * Doesn't return anything, modifies object argument instead.
   *
   * @param structured Parsed header value for 'Content-Type' key
   * @internal
   */
  _handleContentType(structured) {
    this.contentType = structured.value.trim().toLowerCase();
    this.multipart = /^multipart\//i.test(this.contentType) ? this.contentType.substr(this.contentType.indexOf("/") + 1) : false;
    if (this.multipart) {
      const declared = _stripBoundaryControls(structured.params.boundary || this.boundary || "");
      this.boundary = structured.params.boundary = declared || _stripBoundaryControls(this._generateBoundary());
    } else {
      this.boundary = false;
    }
  }
  /**
   * Generates a multipart boundary value
   *
   * @return boundary value
   * @internal
   */
  _generateBoundary() {
    return _stripBoundaryControls(this.rootNode.boundaryPrefix + "-" + this.rootNode.baseBoundary) + "-Part_" + this._nodeId;
  }
  /**
   * Encodes a header value the way this node encodes it in the generated message:
   * address headers are punycoded and mime encoded, message id headers get their
   * angle brackets, a Date object is formatted and any other value is mime encoded
   * when it holds non-ascii or control characters (using the node's `textEncoding`).
   *
   * The result is a single unfolded line without the key. Fold it before writing it
   * into a message, `key + ': ' + value` folded at 76 characters is what the node does.
   *
   * @param key Header key, case insensitive
   * @param value Header value
   * @returns Encoded header value
   */
  encodeHeaderValue(key, value) {
    key = this._normalizeHeaderKey(key);
    switch (key) {
      // Structured headers
      case "From":
      case "Sender":
      case "To":
      case "Cc":
      case "Bcc":
      case "Reply-To":
        return this._convertAddresses(this._parseAddresses(value));
      // values enclosed in <>
      case "Message-ID":
      case "In-Reply-To":
      case "Content-Id":
        value = (value || "").toString().replace(/\r?\n|\r/g, " ").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "");
        if (value.charAt(0) !== "<") {
          value = "<" + value;
        }
        if (value.charAt(value.length - 1) !== ">") {
          value = value + ">";
        }
        return value;
      // space separated list of values enclosed in <>
      case "References": {
        const ids = [];
        for (const entry of [].concat(value || "")) {
          const elm = (entry || "").toString().replace(/\r?\n|\r/g, " ").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "").trim();
          for (let id of stripWhitespaceInAngleBrackets(elm).split(/\s+/)) {
            if (id.charAt(0) !== "<") {
              id = "<" + id;
            }
            if (id.charAt(id.length - 1) !== ">") {
              id = id + ">";
            }
            ids.push(id);
          }
        }
        return ids.join(" ").trim();
      }
      case "Date":
        if (Object.prototype.toString.call(value) === "[object Date]") {
          return value.toUTCString().replace(/GMT/, "+0000");
        }
        value = (value || "").toString().replace(/\r?\n|\r/g, " ");
        return this._encodeHeaderText(value);
      case "Content-Type":
      case "Content-Disposition":
        return (value || "").toString().replace(/\r?\n|\r/g, " ");
      default:
        value = (value || "").toString().replace(/\r?\n|\r/g, " ");
        return this._encodeHeaderText(value);
    }
  }
  /**
   * Encodes a header value without a node at hand. Same as the instance method of a
   * node created with the given options.
   *
   * @param key Header key, case insensitive
   * @param value Header value
   * @param [options] Encoding options
   * @param [options.textEncoding] either 'Q' (the default) or 'B'
   * @returns Encoded header value
   */
  static encodeHeaderValue(key, value, options) {
    return new _MimeNode(false, { textEncoding: options?.textEncoding }).encodeHeaderValue(key, value);
  }
  /**
   * Alias of encodeHeaderValue, kept for callers that used the method before it was public
   *
   * @internal
   */
  _encodeHeaderValue(key, value) {
    return this.encodeHeaderValue(key, value);
  }
  /**
   * Rebuilds address object using punycode and other adjustments
   *
   * @param addresses An array of address objects
   * @param [uniqueList] An array to be populated with addresses
   * @param [seenAddresses] Addresses already added to uniqueList, shared with recursive calls to keep deduplication linear
   * @return address string
   * @internal
   */
  _convertAddresses(addresses, uniqueList, seenAddresses) {
    const values = [];
    uniqueList = uniqueList || [];
    if (!seenAddresses) {
      seenAddresses = /* @__PURE__ */ new Set();
      for (let i = 0; i < uniqueList.length; i++) {
        seenAddresses.add(uniqueList[i].address);
      }
    }
    [].concat(addresses || []).forEach((address) => {
      if (address.address) {
        address.address = this._normalizeAddress(address.address);
        if (!address.name) {
          values.push(PLAIN_ADDRESS.test(address.address) ? address.address : `<${address.address}>`);
        } else {
          values.push(`${this._encodeAddressName(address.name)} <${address.address}>`);
        }
        if (!seenAddresses.has(address.address)) {
          seenAddresses.add(address.address);
          uniqueList.push(address);
        }
      } else if (address.group) {
        const groupListAddresses = (address.group.length ? this._convertAddresses(address.group, uniqueList, seenAddresses) : "").trim();
        values.push(`${this._encodeAddressName(address.name)}:${groupListAddresses};`);
      }
    });
    return values.join(", ");
  }
  /**
   * Normalizes an email address
   *
   * @param address An array of address objects
   * @return address string
   * @internal
   */
  _normalizeAddress(address) {
    address = (address || "").toString().replace(/[\x00-\x1F\x7F<>]+/g, " ").trim();
    if (!address) {
      return address;
    }
    const literal = address.charAt(address.length - 1) === "]" ? DOMAIN_LITERAL_TAIL2.exec(address) : null;
    const lastAt = literal ? address.length - literal[1].length - 1 : address.lastIndexOf("@");
    if (lastAt < 0) {
      return this._normalizeLocalPart(address);
    }
    const user = address.substr(0, lastAt);
    const domain = address.substr(lastAt + 1);
    let encodedDomain = domain;
    const smtputf8 = /[\x80-\uFFFF]/.test(user);
    try {
      encodedDomain = normalizeDomain(domain.toLowerCase(), smtputf8);
    } catch (_err) {
    }
    return `${this._normalizeLocalPart(user)}@${encodedDomain}`;
  }
  /**
   * Normalizes the local part of an address into a form that can be emitted as is.
   *
   * A local part is either a dot-atom or a quoted-string, anything else is not a valid
   * addr-spec. The quotes of a quoted local part get lost along the way, and a bare
   * 'user@evil.com@good.com' leaves it to the receiver which '@' splits the domain off,
   * while the split here is always at the last one. So whatever is not already one of
   * the two valid forms goes back out as a quoted-string.
   *
   * @param user Local part of an address
   * @return Local part as a dot-atom or as a quoted-string
   * @internal
   */
  _normalizeLocalPart(user) {
    if (DOT_ATOM.test(user) || QUOTED_STRING.test(user)) {
      return user;
    }
    return quoteString(user);
  }
  /**
   * If needed, mime encodes the name part
   *
   * @param name Name part of an address
   * @returns Mime word encoded string if needed
   * @internal
   */
  _encodeAddressName(name2) {
    if (!/^[\w ]*$/.test(name2)) {
      if (/^[\x20-\x7e]*$/.test(name2)) {
        return quoteString(name2);
      } else {
        return encodeWord(name2, this._getTextEncoding(name2), 52);
      }
    }
    return name2;
  }
  /**
   * Encodes an unstructured header value. Such a value can only carry VCHAR and WSP, so a
   * control char or DEL has to be forced into the mime encoded word that a non-ascii value
   * would get anyway. HT stays as it is, it is valid folding whitespace here.
   *
   * @param value Header value to encode
   * @returns Mime word encoded string if needed
   * @internal
   */
  _encodeHeaderText(value) {
    return /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value) ? encodeWord(value, this._getTextEncoding(value), 52) : (
      // encodeWords only encodes if needed, otherwise the original string is returned
      this._encodeWords(value)
    );
  }
  /**
   * If needed, mime encodes the name part
   *
   * @param value Name part of an address
   * @returns Mime word encoded string if needed
   * @internal
   */
  _encodeWords(value) {
    return encodeWords(value, this._getTextEncoding(value), 52, true);
  }
  /**
   * Detects best mime encoding for a text value
   *
   * @param value Value to check for
   * @return either 'Q' or 'B'
   * @internal
   */
  _getTextEncoding(value) {
    value = (value || "").toString();
    if (this.textEncoding) {
      return this.textEncoding;
    }
    let nonLatinLen = 0;
    let latinLen = 0;
    for (let i = 0, len = value.length; i < len; i++) {
      const code = value.charCodeAt(i);
      if (code >= 0 && code <= 8 || code === 11 || code === 12 || code >= 14 && code <= 31 || code >= 128) {
        nonLatinLen++;
      } else if (code >= 65 && code <= 90 || code >= 97 && code <= 122) {
        latinLen++;
      }
    }
    return nonLatinLen < latinLen ? "Q" : "B";
  }
  /**
   * Generates a message id
   *
   * @return Random Message-ID value
   * @internal
   */
  _generateMessageId() {
    return "<" + [2, 2, 2, 6].reduce(
      // crux to generate UUID-like random strings
      (prev, len) => prev + "-" + crypto2.randomBytes(len).toString("hex"),
      crypto2.randomBytes(4).toString("hex")
    ) + "@" + // try to use the domain of the FROM address or fallback to server hostname
    (this.getEnvelope().from || this.hostname || "localhost").split("@").pop() + ">";
  }
};
var mime_node_default = MimeNode;

// node_modules/nodemailer/dist/esm/mail-composer/index.js
function isContentObject(value) {
  const content = value;
  return typeof value === "object" && !!(content.content || content.path || content.href || content.raw);
}
function fitsSevenBit(content) {
  let at;
  let length;
  if (typeof content === "string") {
    at = (i) => content.charCodeAt(i);
    length = content.length;
  } else if (Buffer.isBuffer(content)) {
    at = (i) => content[i];
    length = content.length;
  } else {
    return false;
  }
  let lineLength = 0;
  for (let i = 0; i < length; i++) {
    const c = at(i);
    if (c === 0 || c > 127) {
      return false;
    }
    if (c === 10 || c === 13) {
      lineLength = 0;
    } else if (++lineLength > 998) {
      return false;
    }
  }
  return true;
}
var MailComposer = class {
  constructor(mail) {
    this.mail = mail || {};
    this.message = false;
  }
  /**
   * Builds MimeNode instance
   */
  compile() {
    this._alternatives = this.getAlternatives();
    this._htmlNode = this._alternatives.filter((alternative) => /^text\/html\b/i.test(alternative.contentType)).pop();
    this._attachments = this.getAttachments(!!this._htmlNode);
    this._useRelated = !!(this._htmlNode && this._attachments.related.length);
    this._useAlternative = this._alternatives.length > 1;
    this._useMixed = this._attachments.attached.length > 1 || this._alternatives.length && this._attachments.attached.length === 1;
    if (this.mail.raw) {
      this.message = new mime_node_default("message/rfc822", {
        newline: this.mail.newline,
        disableUrlAccess: this.mail.disableUrlAccess,
        disableFileAccess: this.mail.disableFileAccess
      }).setRaw(this.mail.raw);
    } else if (this._useMixed) {
      this.message = this._createMixed();
    } else if (this._useAlternative) {
      this.message = this._createAlternative();
    } else if (this._useRelated) {
      this.message = this._createRelated();
    } else {
      this.message = this._createContentNode(false, [].concat(this._alternatives || []).concat(this._attachments.attached || []).shift() || {
        contentType: "text/plain",
        content: ""
      });
    }
    if (this.mail.headers) {
      this.message.addHeader(this.mail.headers);
    }
    ["from", "sender", "to", "cc", "bcc", "reply-to", "in-reply-to", "references", "subject", "message-id", "date"].forEach((header) => {
      const key = header.replace(/-(\w)/g, (o, c) => c.toUpperCase());
      if (this.mail[key]) {
        this.message.setHeader(header, this.mail[key]);
      }
    });
    if (this.mail.envelope) {
      this.message.setEnvelope(this.mail.envelope);
    }
    this.message.messageId();
    return this.message;
  }
  /**
   * List all attachments. Resulting attachment objects can be used as input for MimeNode nodes
   *
   * @param findRelated If true separate related attachments from attached ones
   * @returns An object of arrays (`related` and `attached`)
   */
  getAttachments(findRelated) {
    let eventObject;
    const attachments = [].concat(this.mail.attachments || []).map((attachment, i) => {
      if (/^data:/i.test(attachment.path || attachment.href)) {
        attachment = this._processDataUrl(attachment);
      }
      const contentType = attachment.contentType || detectMimeType2(attachment.filename || attachment.path || attachment.href || "bin");
      const isImage = /^image\//i.test(contentType);
      const isMessageNode = /^message\//i.test(contentType);
      const contentDisposition = attachment.contentDisposition || (isMessageNode || isImage && attachment.cid ? "inline" : "attachment");
      let contentTransferEncoding;
      if ("contentTransferEncoding" in attachment) {
        contentTransferEncoding = attachment.contentTransferEncoding;
      } else if (isMessageNode) {
        contentTransferEncoding = !attachment.encoding && fitsSevenBit(attachment.content) ? "7bit" : "8bit";
      } else {
        contentTransferEncoding = "base64";
      }
      const data = {
        contentType,
        contentDisposition,
        contentTransferEncoding
      };
      if (attachment.filename) {
        data.filename = attachment.filename;
      } else if (!isMessageNode && attachment.filename !== false) {
        data.filename = (attachment.path || attachment.href || "").split(/[/\\]/).pop().split("?").shift() || "attachment-" + (i + 1);
        if (data.filename.indexOf(".") < 0) {
          data.filename += "." + detectExtension2(data.contentType);
        }
      }
      if (/^https?:\/\//i.test(attachment.path)) {
        attachment.href = attachment.path;
        attachment.path = void 0;
      }
      if (attachment.cid) {
        data.cid = attachment.cid;
      }
      if (attachment.raw) {
        data.raw = attachment.raw;
      } else if (attachment.path) {
        data.content = {
          path: attachment.path
        };
      } else if (attachment.href) {
        data.content = {
          href: attachment.href,
          httpHeaders: attachment.httpHeaders,
          tls: attachment.tls
        };
      } else {
        data.content = attachment.content || "";
      }
      if (attachment.encoding) {
        data.encoding = attachment.encoding;
      }
      if (attachment.headers) {
        data.headers = attachment.headers;
      }
      return data;
    });
    if (this.mail.icalEvent) {
      eventObject = Object.assign({}, this._getIcalEvent());
      eventObject.contentType = "application/ics";
      if (!eventObject.headers) {
        eventObject.headers = {};
      }
      eventObject.filename = eventObject.filename || "invite.ics";
      eventObject.headers["Content-Disposition"] = "attachment";
      eventObject.headers["Content-Transfer-Encoding"] = "base64";
    }
    if (!findRelated) {
      return {
        attached: attachments.concat(eventObject || []),
        related: []
      };
    }
    return {
      attached: attachments.filter((attachment) => !attachment.cid).concat(eventObject || []),
      related: attachments.filter((attachment) => !!attachment.cid)
    };
  }
  /**
   * Returns the icalEvent value with `path`/`href`/data uri input normalized into
   * a `content` entry, the same way as for regular attachments. The same event is
   * included twice (as a text/calendar alternative and as an application/ics
   * attachment), so the shared content object is marked to be resolved just once
   * and the buffered result is reused by the second node.
   *
   * @returns Normalized icalEvent data
   * @internal
   */
  _getIcalEvent() {
    if (!this._icalEvent) {
      let icalEvent;
      if (isContentObject(this.mail.icalEvent)) {
        icalEvent = copyOwnKeys({}, this.mail.icalEvent);
      } else {
        icalEvent = {
          content: this.mail.icalEvent
        };
      }
      if (/^data:/i.test(icalEvent.path || icalEvent.href)) {
        icalEvent = this._processDataUrl(icalEvent);
      }
      if (/^https?:\/\//i.test(icalEvent.path)) {
        icalEvent.href = icalEvent.path;
        icalEvent.path = void 0;
      }
      if (!icalEvent.raw) {
        if (icalEvent.path) {
          icalEvent.content = {
            path: icalEvent.path
          };
          icalEvent.path = void 0;
        } else if (icalEvent.href) {
          icalEvent.content = {
            href: icalEvent.href,
            httpHeaders: icalEvent.httpHeaders,
            tls: icalEvent.tls
          };
          icalEvent.href = void 0;
        }
      }
      if (icalEvent.content && typeof icalEvent.content === "object") {
        icalEvent.content._resolve = true;
      }
      this._icalEvent = icalEvent;
    }
    return this._icalEvent;
  }
  /**
   * List alternatives. Resulting objects can be used as input for MimeNode nodes
   *
   * @returns An array of alternative elements. Includes the `text` and `html` values as well
   */
  getAlternatives() {
    const alternatives = [];
    let text, html, watchHtml, amp, eventObject;
    if (this.mail.text) {
      if (isContentObject(this.mail.text)) {
        text = this.mail.text;
      } else {
        text = {
          content: this.mail.text
        };
      }
      text.contentType = "text/plain; charset=utf-8";
    }
    if (this.mail.watchHtml) {
      if (isContentObject(this.mail.watchHtml)) {
        watchHtml = this.mail.watchHtml;
      } else {
        watchHtml = {
          content: this.mail.watchHtml
        };
      }
      watchHtml.contentType = "text/watch-html; charset=utf-8";
    }
    if (this.mail.amp) {
      if (isContentObject(this.mail.amp)) {
        amp = this.mail.amp;
      } else {
        amp = {
          content: this.mail.amp
        };
      }
      amp.contentType = "text/x-amp-html; charset=utf-8";
    }
    if (this.mail.icalEvent) {
      eventObject = Object.assign({}, this._getIcalEvent());
      eventObject.filename = false;
      eventObject.contentType = "text/calendar; charset=utf-8; method=" + (eventObject.method || "PUBLISH").toString().trim().toUpperCase();
      if (!eventObject.headers) {
        eventObject.headers = {};
      }
    }
    if (this.mail.html) {
      if (isContentObject(this.mail.html)) {
        html = this.mail.html;
      } else {
        html = {
          content: this.mail.html
        };
      }
      html.contentType = "text/html; charset=utf-8";
    }
    [].concat(text || []).concat(watchHtml || []).concat(amp || []).concat(html || []).concat(eventObject || []).concat(this.mail.alternatives || []).forEach((alternative) => {
      if (/^data:/i.test(alternative.path || alternative.href)) {
        alternative = this._processDataUrl(alternative);
      }
      const data = {
        contentType: alternative.contentType || detectMimeType2(alternative.filename || alternative.path || alternative.href || "txt"),
        contentTransferEncoding: alternative.contentTransferEncoding
      };
      if (alternative.filename) {
        data.filename = alternative.filename;
      }
      if (/^https?:\/\//i.test(alternative.path)) {
        alternative.href = alternative.path;
        alternative.path = void 0;
      }
      if (alternative.raw) {
        data.raw = alternative.raw;
      } else if (alternative.path) {
        data.content = {
          path: alternative.path
        };
      } else if (alternative.href) {
        data.content = {
          href: alternative.href,
          httpHeaders: alternative.httpHeaders,
          tls: alternative.tls
        };
      } else {
        data.content = alternative.content || "";
      }
      if (alternative.encoding) {
        data.encoding = alternative.encoding;
      }
      if (alternative.headers) {
        data.headers = alternative.headers;
      }
      alternatives.push(data);
    });
    return alternatives;
  }
  /**
   * Builds multipart/mixed node. It should always contain different type of elements on the same level
   * eg. text + attachments
   *
   * @param parentNode Parent for this note. If it does not exist, a root node is created
   * @returns MimeNode node element
   * @internal
   */
  _createMixed(parentNode) {
    const node = parentNode ? parentNode.createChild("multipart/mixed", {
      disableUrlAccess: this.mail.disableUrlAccess,
      disableFileAccess: this.mail.disableFileAccess,
      normalizeHeaderKey: this.mail.normalizeHeaderKey,
      newline: this.mail.newline
    }) : new mime_node_default("multipart/mixed", {
      baseBoundary: this.mail.baseBoundary,
      textEncoding: this.mail.textEncoding,
      boundaryPrefix: this.mail.boundaryPrefix,
      disableUrlAccess: this.mail.disableUrlAccess,
      disableFileAccess: this.mail.disableFileAccess,
      normalizeHeaderKey: this.mail.normalizeHeaderKey,
      newline: this.mail.newline
    });
    if (this._useAlternative) {
      this._createAlternative(node);
    } else if (this._useRelated) {
      this._createRelated(node);
    }
    [].concat(!this._useAlternative && this._alternatives || []).concat(this._attachments.attached || []).forEach((element) => {
      if (!this._useRelated || element !== this._htmlNode) {
        this._createContentNode(node, element);
      }
    });
    return node;
  }
  /**
   * Builds multipart/alternative node. It should always contain same type of elements on the same level
   * eg. text + html view of the same data
   *
   * @param parentNode Parent for this note. If it does not exist, a root node is created
   * @returns MimeNode node element
   * @internal
   */
  _createAlternative(parentNode) {
    const node = parentNode ? parentNode.createChild("multipart/alternative", {
      disableUrlAccess: this.mail.disableUrlAccess,
      disableFileAccess: this.mail.disableFileAccess,
      normalizeHeaderKey: this.mail.normalizeHeaderKey,
      newline: this.mail.newline
    }) : new mime_node_default("multipart/alternative", {
      baseBoundary: this.mail.baseBoundary,
      textEncoding: this.mail.textEncoding,
      boundaryPrefix: this.mail.boundaryPrefix,
      disableUrlAccess: this.mail.disableUrlAccess,
      disableFileAccess: this.mail.disableFileAccess,
      normalizeHeaderKey: this.mail.normalizeHeaderKey,
      newline: this.mail.newline
    });
    this._alternatives.forEach((alternative) => {
      if (this._useRelated && this._htmlNode === alternative) {
        this._createRelated(node);
      } else {
        this._createContentNode(node, alternative);
      }
    });
    return node;
  }
  /**
   * Builds multipart/related node. It should always contain html node with related attachments
   *
   * @param parentNode Parent for this note. If it does not exist, a root node is created
   * @returns MimeNode node element
   * @internal
   */
  _createRelated(parentNode) {
    const node = parentNode ? parentNode.createChild('multipart/related; type="text/html"', {
      disableUrlAccess: this.mail.disableUrlAccess,
      disableFileAccess: this.mail.disableFileAccess,
      normalizeHeaderKey: this.mail.normalizeHeaderKey,
      newline: this.mail.newline
    }) : new mime_node_default('multipart/related; type="text/html"', {
      baseBoundary: this.mail.baseBoundary,
      textEncoding: this.mail.textEncoding,
      boundaryPrefix: this.mail.boundaryPrefix,
      disableUrlAccess: this.mail.disableUrlAccess,
      disableFileAccess: this.mail.disableFileAccess,
      normalizeHeaderKey: this.mail.normalizeHeaderKey,
      newline: this.mail.newline
    });
    this._createContentNode(node, this._htmlNode);
    this._attachments.related.forEach((alternative) => this._createContentNode(node, alternative));
    return node;
  }
  /**
   * Creates a regular node with contents
   *
   * @param parentNode Parent for this note. If it does not exist, a root node is created
   * @param element Node data
   * @returns MimeNode node element
   * @internal
   */
  _createContentNode(parentNode, element) {
    element = element || {};
    element.content = element.content || "";
    const encoding = (element.encoding || "utf8").toString().toLowerCase().replace(/[-_\s]/g, "");
    const node = parentNode ? parentNode.createChild(element.contentType, {
      filename: element.filename,
      textEncoding: this.mail.textEncoding,
      disableUrlAccess: this.mail.disableUrlAccess,
      disableFileAccess: this.mail.disableFileAccess,
      normalizeHeaderKey: this.mail.normalizeHeaderKey,
      newline: this.mail.newline
    }) : new mime_node_default(element.contentType, {
      filename: element.filename,
      baseBoundary: this.mail.baseBoundary,
      textEncoding: this.mail.textEncoding,
      boundaryPrefix: this.mail.boundaryPrefix,
      disableUrlAccess: this.mail.disableUrlAccess,
      disableFileAccess: this.mail.disableFileAccess,
      normalizeHeaderKey: this.mail.normalizeHeaderKey,
      newline: this.mail.newline
    });
    if (element.headers) {
      node.addHeader(element.headers);
    }
    if (element.cid) {
      node.setHeader("Content-Id", "<" + element.cid.replace(/[<>]/g, "") + ">");
    }
    if (element.contentTransferEncoding) {
      node.setHeader("Content-Transfer-Encoding", element.contentTransferEncoding);
    } else if (this.mail.encoding && /^text\//i.test(element.contentType)) {
      node.setHeader("Content-Transfer-Encoding", this.mail.encoding);
    }
    if (!/^text\//i.test(element.contentType) || element.contentDisposition) {
      node.setHeader("Content-Disposition", element.contentDisposition || (element.cid && /^image\//i.test(element.contentType) ? "inline" : "attachment"));
    }
    if (typeof element.content === "string" && !["utf8", "usascii", "ascii"].includes(encoding)) {
      element.content = Buffer.from(element.content, encoding);
    }
    if (element.raw) {
      node.setRaw(element.raw);
    } else {
      node.setContent(element.content);
    }
    return node;
  }
  /**
   * Parses data uri and converts it to a Buffer
   *
   * @param element Content element
   * @return Parsed element
   * @internal
   */
  _processDataUrl(element) {
    const dataUrl = element.path || element.href;
    if (!dataUrl || typeof dataUrl !== "string") {
      return element;
    }
    if (!dataUrl.startsWith("data:")) {
      return element;
    }
    if (dataUrl.length > 52428800) {
      let detectedType = "application/octet-stream";
      const commaPos = dataUrl.indexOf(",");
      if (commaPos > 0 && commaPos < 200) {
        const header = dataUrl.substring(5, commaPos);
        const parts = header.split(";");
        if (parts[0] && parts[0].includes("/")) {
          detectedType = parts[0].trim();
        }
      }
      return Object.assign(copyOwnKeys({}, element), {
        path: false,
        href: false,
        content: Buffer.alloc(0),
        contentType: element.contentType || detectedType
      });
    }
    let parsedDataUri;
    try {
      parsedDataUri = parseDataURI(dataUrl);
    } catch (_err) {
      return element;
    }
    if (!parsedDataUri) {
      return element;
    }
    element.content = parsedDataUri.data;
    element.contentType = element.contentType || parsedDataUri.contentType;
    if ("path" in element) {
      element.path = false;
    }
    if ("href" in element) {
      element.href = false;
    }
    return element;
  }
};
var mail_composer_default = MailComposer;

// node_modules/nodemailer/dist/esm/dkim/message-parser.js
import { Transform as Transform6 } from "node:stream";
function _trimFieldName(str) {
  let start = 0;
  let end = str.length;
  while (start < end && (str.charCodeAt(start) === 32 || str.charCodeAt(start) === 9)) {
    start++;
  }
  while (end > start && (str.charCodeAt(end - 1) === 32 || str.charCodeAt(end - 1) === 9)) {
    end--;
  }
  return str.slice(start, end);
}
var MessageParser = class extends Transform6 {
  constructor(options) {
    super(options);
    this.lastBytes = Buffer.alloc(4);
    this.headersParsed = false;
    this.headerBytes = 0;
    this.headerChunks = [];
    this.rawHeaders = false;
    this.bodySize = 0;
  }
  /**
   * Keeps count of the last 4 bytes in order to detect line breaks on chunk boundaries
   *
   * @param data Next data chunk from the stream
   */
  updateLastBytes(data) {
    const lblen = this.lastBytes.length;
    const nblen = Math.min(data.length, lblen);
    for (let i = 0, len = lblen - nblen; i < len; i++) {
      this.lastBytes[i] = this.lastBytes[i + nblen];
    }
    for (let i = 1; i <= nblen; i++) {
      this.lastBytes[lblen - i] = data[data.length - i];
    }
  }
  /**
   * Finds and removes message headers from the remaining body. We want to keep
   * headers separated until final delivery to be able to modify these
   *
   * @param data Next chunk of data
   * @return Returns true if headers are already found or false otherwise
   */
  checkHeaders(data) {
    if (this.headersParsed) {
      return true;
    }
    const lblen = this.lastBytes.length;
    let headerPos = 0;
    for (let i = 0, len = this.lastBytes.length + data.length; i < len; i++) {
      let chr;
      if (i < lblen) {
        chr = this.lastBytes[i];
      } else {
        chr = data[i - lblen];
      }
      if (chr === 10 && i) {
        const pr1 = i - 1 < lblen ? this.lastBytes[i - 1] : data[i - 1 - lblen];
        const pr2 = i > 1 ? i - 2 < lblen ? this.lastBytes[i - 2] : data[i - 2 - lblen] : false;
        if (pr1 === 10) {
          this.headersParsed = true;
          headerPos = i - lblen + 1;
          this.headerBytes += headerPos;
          break;
        } else if (pr1 === 13 && pr2 === 10) {
          this.headersParsed = true;
          headerPos = i - lblen + 1;
          this.headerBytes += headerPos;
          break;
        }
      }
    }
    if (this.headersParsed) {
      this.headerChunks.push(data.slice(0, headerPos));
      this.rawHeaders = Buffer.concat(this.headerChunks, this.headerBytes);
      this.headerChunks = null;
      this.emit("headers", this.parseHeaders());
      if (data.length > headerPos) {
        const chunk = data.slice(headerPos);
        this.bodySize += chunk.length;
        this.push(chunk);
      }
      return false;
    }
    this.headerBytes += data.length;
    this.headerChunks.push(data);
    this.updateLastBytes(data);
    return false;
  }
  /** @internal */
  _transform(chunk, encoding, callback) {
    if (!chunk || !chunk.length) {
      return callback();
    }
    if (typeof chunk === "string") {
      chunk = Buffer.from(chunk, encoding);
    }
    let headersFound;
    try {
      headersFound = this.checkHeaders(chunk);
    } catch (E) {
      return callback(E);
    }
    if (headersFound) {
      this.bodySize += chunk.length;
      this.push(chunk);
    }
    callback();
  }
  /** @internal */
  _flush(callback) {
    if (this.headerChunks) {
      this.rawHeaders = Buffer.concat(this.headerChunks, this.headerBytes);
      this.headerChunks = null;
      this.emit("headers", this.parseHeaders());
    }
    callback();
  }
  parseHeaders() {
    const rawLines = (this.rawHeaders || Buffer.alloc(0)).toString("binary").split(/\r?\n/);
    const lines = [];
    for (const rawLine of rawLines) {
      if (lines.length && /^[ \t]/.test(rawLine)) {
        lines[lines.length - 1] += "\n" + rawLine;
      } else {
        lines.push(rawLine);
      }
    }
    return lines.filter((line) => /[^ \t\r]/.test(line)).map((line) => ({
      key: _trimFieldName(line.substr(0, line.indexOf(":"))).toLowerCase(),
      line
    }));
  }
};
var message_parser_default = MessageParser;

// node_modules/nodemailer/dist/esm/dkim/relaxed-body.js
import { Transform as Transform7 } from "node:stream";
import crypto3 from "node:crypto";
var CHAR_CR = 13;
var CHAR_LF = 10;
var CHAR_SPACE = 32;
var CHAR_TAB = 9;
var CRLF = Buffer.from("\r\n");
var EMPTY_LINES = Buffer.alloc(4096, CRLF);
var RelaxedBody = class extends Transform7 {
  constructor(options) {
    super();
    options = options || {};
    this.bodyHash = crypto3.createHash(options.hashAlgo || "sha256");
    this.byteLength = 0;
    this.debug = options.debug;
    this._debugBody = options.debug ? [] : false;
    this._lineHasContent = false;
    this._pendingWsp = false;
    this._pendingCr = false;
    this._pendingEmptyLines = 0;
  }
  /** @internal */
  _hashCanonical(data) {
    if (!data.length) {
      return;
    }
    this.bodyHash.update(data);
    if (this._debugBody) {
      this._debugBody.push(Buffer.from(data));
    }
  }
  /** @internal */
  _hashEmptyLines() {
    while (this._pendingEmptyLines > 0) {
      const count = Math.min(this._pendingEmptyLines, EMPTY_LINES.length / 2);
      this._hashCanonical(EMPTY_LINES.subarray(0, count * 2));
      this._pendingEmptyLines -= count;
    }
  }
  /**
   * Writes a content byte, with the space a pending run of whitespace collapses to,
   * into the output buffer and returns the new write position. Kept a method rather
   * than a closure so the write position stays a plain local in the byte loop
   * @internal
   */
  _emitContent(out, outPos, c) {
    if (!this._lineHasContent) {
      if (this._pendingEmptyLines) {
        this._hashCanonical(out.subarray(0, outPos));
        outPos = 0;
        this._hashEmptyLines();
      }
      this._lineHasContent = true;
    }
    if (this._pendingWsp) {
      out[outPos++] = CHAR_SPACE;
      this._pendingWsp = false;
    }
    out[outPos++] = c;
    return outPos;
  }
  updateHash(chunk, final) {
    const out = Buffer.allocUnsafe(chunk.length * 2 + 2);
    let outPos = 0;
    for (let i = 0; i < chunk.length; i++) {
      const c = chunk[i];
      if (c === CHAR_LF) {
        if (this._lineHasContent) {
          out[outPos++] = CHAR_CR;
          out[outPos++] = CHAR_LF;
          this._lineHasContent = false;
        } else {
          this._pendingEmptyLines++;
        }
        this._pendingWsp = false;
        this._pendingCr = false;
        continue;
      }
      if (this._pendingCr) {
        outPos = this._emitContent(out, outPos, CHAR_CR);
        this._pendingCr = false;
      }
      if (c === CHAR_CR) {
        this._pendingCr = true;
      } else if (c === CHAR_SPACE || c === CHAR_TAB) {
        this._pendingWsp = true;
      } else {
        outPos = this._emitContent(out, outPos, c);
      }
    }
    if (final && this._pendingCr) {
      outPos = this._emitContent(out, outPos, CHAR_CR);
      this._pendingCr = false;
    }
    this._hashCanonical(out.subarray(0, outPos));
  }
  /** @internal */
  _transform(chunk, encoding, callback) {
    if (!chunk || !chunk.length) {
      return callback();
    }
    if (typeof chunk === "string") {
      chunk = Buffer.from(chunk, encoding);
    }
    this.updateHash(chunk);
    this.byteLength += chunk.length;
    this.push(chunk);
    callback();
  }
  /** @internal */
  _flush(callback) {
    this.updateHash(Buffer.alloc(0), true);
    if (this._lineHasContent) {
      this._hashCanonical(CRLF);
    }
    this.emit("hash", this.bodyHash.digest("base64"), this.debug ? Buffer.concat(this._debugBody) : false);
    callback();
  }
};
var relaxed_body_default = RelaxedBody;

// node_modules/nodemailer/dist/esm/dkim/sign.js
import crypto4 from "node:crypto";
function unsupportedHashAlgoError(hashAlgo) {
  const err = new Error('Unsupported DKIM hash algorithm "' + hashAlgo + '"');
  err.code = ECONFIG;
  return err;
}
function sign(headers, hashAlgo, bodyHash, options) {
  options = options || {};
  const defaultFieldNames = "From:Sender:Reply-To:Subject:Date:Message-ID:To:Cc:MIME-Version:Content-Type:Content-Transfer-Encoding:Content-ID:Content-Description:Resent-Date:Resent-From:Resent-Sender:Resent-To:Resent-Cc:Resent-Message-ID:In-Reply-To:References:List-Id:List-Help:List-Unsubscribe:List-Subscribe:List-Post:List-Owner:List-Archive";
  const fieldNames = options.headerFieldNames || defaultFieldNames;
  const canonicalizedHeaderData = relaxedHeaders(headers, fieldNames, options.skipFields);
  const dkimHeader = generateDKIMHeader(options.domainName, options.keySelector, canonicalizedHeaderData.fieldNames, hashAlgo, bodyHash);
  canonicalizedHeaderData.headers += "dkim-signature:" + relaxedHeaderLine(dkimHeader);
  let signer;
  try {
    signer = crypto4.createSign(("rsa-" + hashAlgo).toUpperCase());
  } catch (_E) {
    throw unsupportedHashAlgoError(hashAlgo);
  }
  signer.update(canonicalizedHeaderData.headers, "latin1");
  let signature;
  try {
    signature = signer.sign(options.privateKey, "base64");
  } catch (_E) {
    return false;
  }
  return dkimHeader + signature.replace(/(^.{73}|.{75}(?!\r?\n|\r))/g, "$&\r\n ").trim();
}
sign.relaxedHeaders = relaxedHeaders;
sign.unsupportedHashAlgoError = unsupportedHashAlgoError;
var sign_default = sign;
function generateDKIMHeader(domainName, keySelector, fieldNames, hashAlgo, bodyHash) {
  const cleanTagValue = (value) => (value || "").toString().replace(/[\x00-\x1f\x7f;=]/g, "");
  const dkim = [
    "v=1",
    "a=rsa-" + hashAlgo,
    "c=relaxed/relaxed",
    "d=" + toASCII(cleanTagValue(domainName)),
    "q=dns/txt",
    "s=" + cleanTagValue(keySelector),
    "bh=" + bodyHash,
    "h=" + cleanTagValue(fieldNames)
  ].join("; ");
  return foldLines("DKIM-Signature: " + dkim, 76) + ";\r\n b=";
}
function relaxedHeaders(headers, fieldNames, skipFields) {
  const includedFields = /* @__PURE__ */ new Set();
  const skip = /* @__PURE__ */ new Set();
  const headerFields = /* @__PURE__ */ new Map();
  (skipFields || "").toLowerCase().split(":").forEach((field) => {
    skip.add(field.trim());
  });
  (fieldNames || "").toLowerCase().split(":").filter((field) => !skip.has(field.trim())).forEach((field) => {
    includedFields.add(field.trim());
  });
  for (let i = headers.length - 1; i >= 0; i--) {
    const line = headers[i];
    if (includedFields.has(line.key) && !headerFields.has(line.key)) {
      headerFields.set(line.key, relaxedHeaderLine(line.line));
    }
  }
  const headersList = [];
  const fields = [];
  includedFields.forEach((field) => {
    if (headerFields.has(field)) {
      fields.push(field);
      headersList.push(field + ":" + headerFields.get(field));
    }
  });
  return {
    headers: headersList.join("\r\n") + "\r\n",
    fieldNames: fields.join(":")
  };
}
function relaxedHeaderLine(line) {
  return line.substr(line.indexOf(":") + 1).replace(/\r?\n/g, "").replace(/[ \t]+/g, " ").replace(/^ | $/g, "");
}

// node_modules/nodemailer/dist/esm/dkim/index.js
import { PassThrough as PassThrough3 } from "node:stream";
import fs4 from "node:fs";
import path3 from "node:path";
import crypto5 from "node:crypto";
var DKIM_ALGO = "sha256";
var MAX_MESSAGE_SIZE = 10 * 1024 * 1024;
var DKIMSigner = class {
  constructor(options, keys, input, output) {
    this.options = options || {};
    this.keys = keys;
    this.cacheTreshold = Number(this.options.cacheTreshold) || MAX_MESSAGE_SIZE;
    this.hashAlgo = this.options.hashAlgo || DKIM_ALGO;
    this.cacheDir = this.options.cacheDir || false;
    this.chunks = [];
    this.chunklen = 0;
    this.readPos = 0;
    this.cachePath = this.cacheDir ? path3.join(this.cacheDir, "message." + Date.now() + "-" + crypto5.randomBytes(14).toString("hex")) : false;
    this.cache = false;
    this.headers = false;
    this.bodyHash = false;
    this.parser = false;
    this.relaxedBody = false;
    this.input = input;
    this.output = output;
    this.output.usingCache = false;
    this.hasErrored = false;
    this.input.on("error", (err) => this.fail(err));
    this.output.once("close", () => {
      if (this.output.writableFinished) {
        return;
      }
      this.hasErrored = true;
      this.input.unpipe();
      this.input.destroy();
      this.cleanup();
    });
  }
  /**
   * Ends the output with an error and releases the cache file
   */
  fail(err) {
    this.hasErrored = true;
    this.cleanup();
    this.output.destroy(err);
  }
  cleanup() {
    if (!this.cache || !this.cachePath) {
      return;
    }
    const cache = this.cache;
    this.cache = false;
    cache.destroy();
    fs4.unlink(this.cachePath, () => false);
  }
  createReadCache() {
    this.cache = fs4.createReadStream(this.cachePath);
    this.cache.once("error", (err) => this.fail(err));
    this.cache.once("close", () => {
      this.cleanup();
    });
    this.cache.pipe(this.output);
  }
  sendNextChunk() {
    while (!this.hasErrored) {
      if (this.readPos >= this.chunks.length) {
        if (!this.cache) {
          this.output.end();
          return;
        }
        return this.createReadCache();
      }
      const chunk = this.chunks[this.readPos++];
      if (this.output.write(chunk) === false) {
        this.output.once("drain", () => {
          this.sendNextChunk();
        });
        return;
      }
    }
  }
  sendSignedOutput() {
    if (this.hasErrored) {
      return;
    }
    let keyPos = 0;
    const signNextKey = () => {
      if (keyPos >= this.keys.length) {
        this.output.write(this.parser.rawHeaders);
        setImmediate(() => this.sendNextChunk());
        return;
      }
      const key = this.keys[keyPos++];
      let dkimField;
      try {
        dkimField = sign_default(this.headers, this.hashAlgo, this.bodyHash, {
          domainName: key.domainName,
          keySelector: key.keySelector,
          privateKey: key.privateKey,
          headerFieldNames: this.options.headerFieldNames,
          skipFields: this.options.skipFields
        });
      } catch (err) {
        this.fail(err);
        return;
      }
      if (dkimField) {
        this.output.write(Buffer.from(dkimField + "\r\n"));
      }
      setImmediate(signNextKey);
    };
    if (this.bodyHash && this.headers) {
      return signNextKey();
    }
    this.output.write(this.parser.rawHeaders);
    this.sendNextChunk();
  }
  createWriteCache() {
    this.output.usingCache = true;
    this.cache = fs4.createWriteStream(this.cachePath, { mode: 384 });
    this.cache.once("error", (err) => {
      this.relaxedBody.unpipe(this.cache);
      this.relaxedBody.on("readable", () => {
        while (this.relaxedBody.read() !== null) {
        }
      });
      this.fail(err);
    });
    this.cache.once("close", () => {
      if (this.hasErrored) {
        return;
      }
      this.sendSignedOutput();
    });
    this.relaxedBody.removeAllListeners("readable");
    this.relaxedBody.pipe(this.cache);
  }
  signStream() {
    this.parser = new message_parser_default();
    this.relaxedBody = new relaxed_body_default({
      hashAlgo: this.hashAlgo
    });
    this.parser.on("headers", (value) => {
      this.headers = value;
    });
    this.relaxedBody.on("hash", (value) => {
      this.bodyHash = value;
    });
    this.relaxedBody.on("readable", () => {
      let chunk;
      if (this.cache) {
        return;
      }
      while ((chunk = this.relaxedBody.read()) !== null) {
        this.chunks.push(chunk);
        this.chunklen += chunk.length;
        if (this.chunklen >= this.cacheTreshold && this.cachePath) {
          return this.createWriteCache();
        }
      }
    });
    this.relaxedBody.on("end", () => {
      if (this.cache) {
        return;
      }
      this.sendSignedOutput();
    });
    this.parser.pipe(this.relaxedBody);
    setImmediate(() => this.input.pipe(this.parser));
  }
};
var DKIM = class {
  constructor(options) {
    this.options = options || {};
    this.keys = [].concat(this.options.keys || {
      domainName: options.domainName,
      keySelector: options.keySelector,
      privateKey: options.privateKey
    });
  }
  sign(input, extraOptions) {
    const output = new PassThrough3();
    let inputStream = input;
    let writeValue = false;
    if (Buffer.isBuffer(input)) {
      writeValue = input;
      inputStream = new PassThrough3();
    } else if (typeof input === "string") {
      writeValue = Buffer.from(input);
      inputStream = new PassThrough3();
    }
    let options = this.options;
    if (extraOptions && Object.keys(extraOptions).length) {
      options = copyOwnKeys({}, extraOptions);
      copyOwnKeys(options, this.options);
    }
    const signer = new DKIMSigner(options, this.keys, inputStream, output);
    setImmediate(() => {
      try {
        signer.signStream();
      } catch (_E) {
        signer.fail(sign_default.unsupportedHashAlgoError(signer.hashAlgo));
        return;
      }
      if (writeValue) {
        setImmediate(() => {
          inputStream.end(writeValue);
        });
      }
    });
    return output;
  }
};
var dkim_default = DKIM;

// node_modules/nodemailer/dist/esm/smtp-connection/http-proxy-client.js
import net5 from "node:net";
import tls from "node:tls";
var MAX_RESPONSE_HEADER_BYTES = 64 * 1024;
var unbracket = (host) => typeof host === "string" && host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
function httpProxyClient(proxyUrl, destinationPort, destinationHost, tlsOptions, callback) {
  if (typeof tlsOptions === "function") {
    callback = tlsOptions;
    tlsOptions = {};
  }
  tlsOptions = tlsOptions || {};
  const done = callback;
  destinationPort = Number(destinationPort) || 0;
  if (!destinationPort || /[\r\n]/.test(destinationHost)) {
    const err = new Error("Invalid proxy destination");
    err.code = EPROXY;
    setImmediate(() => done(err));
    return;
  }
  const proxy = parse(proxyUrl);
  const authority = (net5.isIPv6(unbracket(destinationHost)) ? "[" + unbracket(destinationHost) + "]" : destinationHost) + ":" + destinationPort;
  const connectOptions = {
    host: proxy.hostname,
    port: Number(proxy.port) ? Number(proxy.port) : proxy.protocol === "https:" ? 443 : 80
  };
  let connect;
  if (proxy.protocol === "https:") {
    connectOptions.rejectUnauthorized = tlsOptions.rejectUnauthorized !== false;
    connect = tls.connect.bind(tls);
  } else {
    connect = net5.connect.bind(net5);
  }
  const timeout = Number(tlsOptions.timeout) || httpProxyClient.timeout || 30 * 1e3;
  let socket;
  let finished3 = false;
  let timer;
  const cleanup = () => {
    clearTimeout(timer);
    socket.removeListener("data", onSocketData);
    socket.removeListener("error", fail);
    socket.removeListener("close", onEarlyClose);
  };
  function fail(err) {
    if (finished3) {
      return;
    }
    finished3 = true;
    cleanup();
    try {
      socket.destroy();
    } catch (_E) {
    }
    done(err);
  }
  function onEarlyClose() {
    const err = new Error("Proxy closed the connection before the tunnel was established");
    err.code = EPROXY;
    fail(err);
  }
  const chunks = [];
  let received = 0;
  let tail = "";
  function onSocketData(chunk) {
    if (finished3) {
      return;
    }
    const window = tail + chunk.toString("binary");
    const windowEnd = window.indexOf("\r\n\r\n");
    chunks.push(chunk);
    received += chunk.length;
    tail = window.slice(-3);
    if (windowEnd < 0) {
      if (received > MAX_RESPONSE_HEADER_BYTES) {
        const err = new Error("Proxy response headers too large");
        err.code = EPROXY;
        fail(err);
      }
      return;
    }
    socket.removeListener("data", onSocketData);
    socket.pause();
    const headerEnd = received - window.length + windowEnd;
    const response = Buffer.concat(chunks, received);
    if (response.length > headerEnd + 4) {
      socket.unshift(response.subarray(headerEnd + 4));
    }
    const match = response.toString("binary", 0, headerEnd).match(/^HTTP\/\d+\.\d+ (\d+)/i);
    if (!match || (match[1] || "").charAt(0) !== "2") {
      const err = new Error("Invalid response from proxy" + (match && ": " + match[1] || ""));
      err.code = EPROXY;
      return fail(err);
    }
    finished3 = true;
    cleanup();
    const resumeOnData = (event) => {
      if (event === "data") {
        socket.removeListener("newListener", resumeOnData);
        socket.resume();
      }
    };
    socket.on("newListener", resumeOnData);
    return done(null, socket);
  }
  socket = connect(connectOptions, () => {
    if (finished3) {
      return;
    }
    const reqHeaders = {
      Host: authority,
      Connection: "close"
    };
    if (proxy.auth) {
      reqHeaders["Proxy-Authorization"] = "Basic " + Buffer.from(proxy.auth).toString("base64");
    }
    socket.write(
      // HTTP method
      "CONNECT " + authority + " HTTP/1.1\r\n" + // HTTP request headers
      Object.keys(reqHeaders).map((key) => key + ": " + reqHeaders[key]).join("\r\n") + // End request
      "\r\n\r\n"
    );
    socket.on("data", onSocketData);
  });
  timer = setTimeout(() => {
    const err = new Error("Proxy socket timed out");
    err.code = ETIMEDOUT;
    fail(err);
  }, timeout);
  socket.once("error", fail);
  socket.once("close", onEarlyClose);
}
var http_proxy_client_default = httpProxyClient;

// node_modules/nodemailer/dist/esm/mailer/index.js
import util2 from "node:util";

// node_modules/nodemailer/dist/esm/mailer/mail-message.js
var hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
var MailMessage = class {
  constructor(mailer, data) {
    this.mailer = mailer;
    this.data = {};
    this.message = null;
    data = data || {};
    const options = mailer.options || {};
    const defaults = mailer._defaults || {};
    copyOwnKeys(this.data, data);
    this.data.headers = this.data.headers || {};
    copyOwnKeys(this.data, defaults, (key) => hasOwn(this.data, key));
    copyOwnKeys(this.data.headers, defaults.headers, (key) => hasOwn(this.data.headers, key));
    ["disableFileAccess", "disableUrlAccess", "normalizeHeaderKey", "maxRecipients"].forEach((key) => {
      if (key in options) {
        this.data[key] = options[key];
      }
    });
    ["disableFileAccess", "disableUrlAccess"].forEach((key) => {
      if (!(key in options) && hasOwn(defaults, key)) {
        this.data[key] = this.data[key] || defaults[key];
      }
    });
  }
  resolveContent(data, key, options, callback) {
    if (!callback && typeof options === "function") {
      callback = options;
      options = false;
    }
    options = options || {};
    const policy = {
      disableFileAccess: this.data.disableFileAccess || options.disableFileAccess,
      disableUrlAccess: this.data.disableUrlAccess || options.disableUrlAccess
    };
    return resolveContent(data, key, policy, callback);
  }
  resolveAll(callback) {
    const keys = [
      [this.data, "html"],
      [this.data, "text"],
      [this.data, "watchHtml"],
      [this.data, "amp"],
      [this.data, "icalEvent"]
    ];
    if (this.data.alternatives && this.data.alternatives.length) {
      this.data.alternatives.forEach((alternative, i) => {
        keys.push([this.data.alternatives, i]);
      });
    }
    if (this.data.attachments && this.data.attachments.length) {
      this.data.attachments.forEach((attachment, i) => {
        if (!attachment.filename) {
          attachment.filename = (attachment.path || attachment.href || "").split(/[/\\]/).pop().split("?").shift() || "attachment-" + (i + 1);
          if (attachment.filename.indexOf(".") < 0) {
            attachment.filename += "." + detectExtension2(attachment.contentType);
          }
        }
        if (!attachment.contentType) {
          attachment.contentType = detectMimeType2(attachment.filename || attachment.path || attachment.href || "bin");
        }
        keys.push([this.data.attachments, i]);
      });
    }
    const mimeNode = new mime_node_default();
    const addressKeys = ["from", "to", "cc", "bcc", "sender", "replyTo"];
    addressKeys.forEach((address) => {
      let value;
      if (this.message) {
        value = [].concat(mimeNode._parseAddresses(this.message.getHeader(address === "replyTo" ? "reply-to" : address)) || []);
      } else if (this.data[address]) {
        value = [].concat(mimeNode._parseAddresses(this.data[address]) || []);
      }
      if (value && value.length) {
        this.data[address] = value;
      } else if (address in this.data) {
        this.data[address] = null;
      }
    });
    const singleKeys = ["from", "sender"];
    singleKeys.forEach((address) => {
      if (this.data[address]) {
        this.data[address] = this.data[address].shift();
      }
    });
    let pos = 0;
    const resolveNext = () => {
      if (pos >= keys.length) {
        return callback(null, this.data);
      }
      const args = keys[pos++];
      if (!args[0] || !args[0][args[1]]) {
        return resolveNext();
      }
      resolveContent(...args, { disableFileAccess: this.data.disableFileAccess, disableUrlAccess: this.data.disableUrlAccess }, (err, value) => {
        if (err) {
          return callback(err);
        }
        const node = {
          content: value
        };
        if (args[0][args[1]] && typeof args[0][args[1]] === "object" && !Buffer.isBuffer(args[0][args[1]])) {
          copyOwnKeys(node, args[0][args[1]], (key) => key in node || ["content", "path", "href", "raw"].includes(key));
        }
        args[0][args[1]] = node;
        resolveNext();
      });
    };
    setImmediate(() => resolveNext());
  }
  /**
   * Destroys the content streams of the message once sending failed. A stream that was not
   * read to the end would otherwise keep the file or the socket behind it open
   */
  releaseStreams() {
    const data = this.data;
    const values = [data.html, data.text, data.watchHtml, data.amp, data.raw, data.icalEvent];
    for (const key of ["attachments", "alternatives"]) {
      if (Array.isArray(data[key])) {
        for (const entry of data[key]) {
          values.push(entry);
        }
      }
    }
    for (const value of values) {
      if (value && typeof value === "object") {
        destroyStream(value);
        destroyStream(value.content);
        destroyStream(value.raw);
      }
    }
  }
  normalize(callback) {
    const envelope = this.message.getEnvelope();
    const messageId = this.message.messageId();
    this.resolveAll((err, data) => {
      if (err) {
        return callback(err);
      }
      data.envelope = envelope;
      data.messageId = messageId;
      ["html", "text", "watchHtml", "amp"].forEach((key) => {
        if (data[key] && data[key].content) {
          if (typeof data[key].content === "string") {
            data[key] = data[key].content;
          } else if (Buffer.isBuffer(data[key].content)) {
            data[key] = data[key].content.toString();
          }
        }
      });
      if (data.icalEvent && Buffer.isBuffer(data.icalEvent.content)) {
        data.icalEvent.content = data.icalEvent.content.toString("base64");
        data.icalEvent.encoding = "base64";
      }
      if (data.alternatives && data.alternatives.length) {
        data.alternatives.forEach((alternative) => {
          if (alternative && alternative.content && Buffer.isBuffer(alternative.content)) {
            alternative.content = alternative.content.toString("base64");
            alternative.encoding = "base64";
          }
        });
      }
      if (data.attachments && data.attachments.length) {
        data.attachments.forEach((attachment) => {
          if (attachment && attachment.content && Buffer.isBuffer(attachment.content)) {
            attachment.content = attachment.content.toString("base64");
            attachment.encoding = "base64";
          }
        });
      }
      data.normalizedHeaders = {};
      Object.keys(data.headers || {}).forEach((key) => {
        if (isProtoKey(key)) {
          return;
        }
        let value = [].concat(data.headers[key] || []).shift();
        value = value && value.value || value;
        if (value) {
          if (["references", "in-reply-to", "message-id", "content-id"].includes(key)) {
            value = this.message.encodeHeaderValue(key, value);
          }
          data.normalizedHeaders[key] = value;
        }
      });
      if (data.list && typeof data.list === "object") {
        const listHeaders = this._getListHeaders(data.list);
        listHeaders.forEach((entry) => {
          data.normalizedHeaders[entry.key] = entry.value.map((val) => val && val.value || val).join(", ");
        });
      }
      if (data.references) {
        data.normalizedHeaders.references = this.message.encodeHeaderValue("references", data.references);
      }
      if (data.inReplyTo) {
        data.normalizedHeaders["in-reply-to"] = this.message.encodeHeaderValue("in-reply-to", data.inReplyTo);
      }
      return callback(null, data);
    });
  }
  setMailerHeader() {
    if (!this.message || !this.data.xMailer) {
      return;
    }
    this.message.setHeader("X-Mailer", this.data.xMailer);
  }
  setPriorityHeaders() {
    if (!this.message || !this.data.priority) {
      return;
    }
    switch ((this.data.priority || "").toString().toLowerCase()) {
      case "high":
        this.message.setHeader("X-Priority", "1 (Highest)");
        this.message.setHeader("X-MSMail-Priority", "High");
        this.message.setHeader("Importance", "High");
        break;
      case "low":
        this.message.setHeader("X-Priority", "5 (Lowest)");
        this.message.setHeader("X-MSMail-Priority", "Low");
        this.message.setHeader("Importance", "Low");
        break;
      default:
    }
  }
  setListHeaders() {
    if (!this.message || !this.data.list || typeof this.data.list !== "object") {
      return;
    }
    this._getListHeaders(this.data.list).forEach((listHeader) => {
      listHeader.value.forEach((value) => {
        this.message.addHeader(listHeader.key, value);
      });
    });
  }
  /** @internal */
  _getListHeaders(listData) {
    return Object.keys(listData).map((key) => ({
      key: "list-" + key.toLowerCase().trim(),
      value: [].concat(listData[key] || []).map((value) => ({
        prepared: true,
        foldLines: true,
        value: [].concat(value || []).map((value2) => {
          if (typeof value2 === "string") {
            value2 = {
              url: value2
            };
          }
          if (value2 && value2.url) {
            let comment = (value2.comment || "").toString().replace(/\r?\n|\r/g, " ");
            const needsEncoding = !isPlainText(comment) || /\x7f/.test(comment);
            if (key.toLowerCase().trim() === "id") {
              comment = needsEncoding ? encodeWord(comment) : quoteString(comment);
              return (value2.comment ? comment + " " : "") + this._formatListUrl(value2.url).replace(/^<[^:]+:\/{0,2}/, "<");
            }
            comment = needsEncoding ? encodeWord(comment) : comment.replace(/[()\\]/g, "\\$&");
            return this._formatListUrl(value2.url) + (value2.comment ? " (" + comment + ")" : "");
          }
          return "";
        }).filter((value2) => value2).join(", ")
      }))
    }));
  }
  /** @internal */
  _formatListUrl(url) {
    url = url.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "").replace(/[\s<]+|[\s>]+/g, "");
    if (/^(https?|mailto|ftp):/.test(url)) {
      return "<" + url + ">";
    }
    if (/^[^@]+@[^@]+$/.test(url)) {
      return "<mailto:" + url + ">";
    }
    return "<http://" + url + ">";
  }
};

// node_modules/nodemailer/dist/esm/mailer/index.js
import net6 from "node:net";
import dns2 from "node:dns";
import crypto6 from "node:crypto";
var DEFAULT_MAX_RECIPIENTS = 1e5;
var Mail = class extends EventEmitter {
  constructor(transporter, options, defaults) {
    super();
    this.options = options || {};
    this._defaults = defaults || {};
    this._defaultPlugins = {
      compile: [(...args) => this._convertDataImages(...args)],
      stream: []
    };
    this._userPlugins = {
      compile: [],
      stream: []
    };
    this.meta = /* @__PURE__ */ new Map();
    this.dkim = this.options.dkim ? new dkim_default(this.options.dkim) : false;
    this.transporter = transporter;
    this.transporter.mailer = this;
    this.logger = getLogger(this.options, {
      component: this.options.component || "mail"
    });
    this.logger.debug({
      tnx: "create"
    }, "Creating transport: %s", this.getVersionString());
    if (typeof this.transporter.on === "function") {
      this.transporter.on("log", (log) => {
        this.logger.debug({
          tnx: "transport"
        }, "%s: %s", log.type, log.message);
      });
      this.transporter.on("error", (err) => {
        this.logger.error({
          err,
          tnx: "transport"
        }, "Transport Error: %s", err.message);
        this.emit("error", err);
      });
      this.transporter.on("idle", (...args) => {
        this.emit("idle", ...args);
      });
      this.transporter.on("clear", (...args) => {
        this.emit("clear", ...args);
      });
    }
    ["close", "isIdle", "verify"].forEach((method) => {
      this[method] = (...args) => {
        if (typeof this.transporter[method] === "function") {
          if (method === "verify" && typeof this.getSocket === "function") {
            this.transporter.getSocket = this.getSocket;
            this.getSocket = false;
          }
          return this.transporter[method](...args);
        }
        this.logger.warn({
          tnx: "transport",
          methodName: method
        }, "Non existing method %s called for transport", method);
        return false;
      };
    });
    if (this.options.proxy && typeof this.options.proxy === "string") {
      this.setupProxy(this.options.proxy);
    }
  }
  use(step, plugin) {
    step = (step || "").toString();
    if (!this._userPlugins.hasOwnProperty(step)) {
      this._userPlugins[step] = [plugin];
    } else {
      this._userPlugins[step].push(plugin);
    }
    return this;
  }
  sendMail(data, callback = null) {
    let promise;
    if (!callback) {
      promise = new Promise((resolve3, reject) => {
        callback = callbackPromise(resolve3, reject);
      });
    }
    const done = callback;
    if (typeof this.getSocket === "function") {
      this.transporter.getSocket = this.getSocket;
      this.getSocket = false;
    }
    const mail = new MailMessage(this, data);
    const fail = (err) => {
      mail.releaseStreams();
      done(err);
    };
    this.logger.debug({
      tnx: "transport",
      name: this.transporter.name,
      version: this.transporter.version,
      action: "send"
    }, "Sending mail using %s/%s", this.transporter.name, this.transporter.version);
    this._processPlugins("compile", mail, (err) => {
      if (err) {
        this.logger.error({
          err,
          tnx: "plugin",
          action: "compile"
        }, "PluginCompile Error: %s", err.message);
        return fail(err);
      }
      let recipientCount;
      try {
        mail.message = new mail_composer_default(mail.data).compile();
        mail.setMailerHeader();
        mail.setPriorityHeaders();
        mail.setListHeaders();
        recipientCount = mail.message.getEnvelope().to.length;
      } catch (err2) {
        this.logger.error({
          err: err2,
          tnx: "transport",
          action: "send"
        }, "Compile Error: %s", err2.message);
        return fail(err2);
      }
      const maxRecipients = mail.data.maxRecipients === void 0 ? DEFAULT_MAX_RECIPIENTS : mail.data.maxRecipients;
      if (maxRecipients && recipientCount > maxRecipients) {
        const err2 = new Error(`Message has ${recipientCount} recipients, which is over the ${maxRecipients} allowed by maxRecipients`);
        err2.code = EMAXRECIPIENTS;
        this.logger.error({
          err: err2,
          tnx: "transport",
          action: "send"
        }, "Send Error: %s", err2.message);
        return fail(err2);
      }
      this._processPlugins("stream", mail, (err2) => {
        if (err2) {
          this.logger.error({
            err: err2,
            tnx: "plugin",
            action: "stream"
          }, "PluginStream Error: %s", err2.message);
          return fail(err2);
        }
        if (mail.data.dkim || this.dkim) {
          mail.message.processFunc((input) => {
            const dkim = mail.data.dkim ? new dkim_default(mail.data.dkim) : this.dkim;
            this.logger.debug({
              tnx: "DKIM",
              messageId: mail.message.messageId(),
              dkimDomains: dkim.keys.map((key) => key.keySelector + "." + key.domainName).join(", ")
            }, "Signing outgoing message with %s keys", dkim.keys.length);
            return dkim.sign(input, mail.data._dkim);
          });
        }
        this.transporter.send(mail, (...args) => {
          if (args[0]) {
            mail.releaseStreams();
            this.logger.error({
              err: args[0],
              tnx: "transport",
              action: "send"
            }, "Send Error: %s", args[0].message);
          }
          done(...args);
        });
      });
    });
    return promise;
  }
  getVersionString() {
    return util2.format("%s (%s; +%s; %s/%s)", name, version, homepage, this.transporter.name, this.transporter.version);
  }
  /** @internal */
  _processPlugins(step, mail, callback) {
    step = (step || "").toString();
    if (!this._userPlugins.hasOwnProperty(step)) {
      return callback();
    }
    const userPlugins = this._userPlugins[step] || [];
    const defaultPlugins = this._defaultPlugins[step] || [];
    if (userPlugins.length) {
      this.logger.debug({
        tnx: "transaction",
        pluginCount: userPlugins.length,
        step
      }, "Using %s plugins for %s", userPlugins.length, step);
    }
    if (userPlugins.length + defaultPlugins.length === 0) {
      return callback();
    }
    let pos = 0;
    let block = "default";
    const processPlugins = () => {
      let curplugins = block === "default" ? defaultPlugins : userPlugins;
      if (pos >= curplugins.length) {
        if (block === "default" && userPlugins.length) {
          block = "user";
          pos = 0;
          curplugins = userPlugins;
        } else {
          return callback();
        }
      }
      const plugin = curplugins[pos++];
      plugin(mail, (err) => {
        if (err) {
          return callback(err);
        }
        processPlugins();
      });
    };
    processPlugins();
  }
  /**
   * Sets up proxy handler for a Nodemailer object
   *
   * @param proxyUrl Proxy configuration url
   */
  setupProxy(proxyUrl) {
    const proxy = parse(proxyUrl);
    this.getSocket = (options, callback) => {
      const protocol = proxy.protocol.replace(/:$/, "").toLowerCase();
      const configuredTimeout = Number(this.options.connectionTimeout) || 0;
      const connectStartedAt = Number(options.connectStartedAt) || Date.now();
      const connectionTimeout = configuredTimeout ? Math.max(connectStartedAt + configuredTimeout - Date.now(), 1) : void 0;
      if (this.meta.has("proxy_handler_" + protocol)) {
        return this.meta.get("proxy_handler_" + protocol)(proxy, options, callback);
      }
      switch (protocol) {
        // Connect using a HTTP CONNECT method
        case "http":
        case "https":
          http_proxy_client_default(proxy.href, options.port, options.host, connectionTimeout ? Object.assign({}, this.options.tls, { timeout: connectionTimeout }) : this.options.tls || {}, (err2, socket) => {
            if (err2) {
              return callback(err2);
            }
            return callback(null, {
              connection: socket
            });
          });
          return;
        case "socks":
        case "socks5":
        case "socks4":
        case "socks4a": {
          if (!this.meta.has("proxy_socks_module")) {
            let err2 = new Error("Socks module not loaded");
            err2.code = EPROXY;
            return callback(err2);
          }
          const connect = (ipaddress) => {
            const proxyV2 = !!this.meta.get("proxy_socks_module").SocksClient;
            const socksClient = proxyV2 ? this.meta.get("proxy_socks_module").SocksClient : this.meta.get("proxy_socks_module");
            const proxyType = Number(proxy.protocol.replace(/\D/g, "")) || 5;
            const connectionOpts = {
              proxy: {
                ipaddress,
                port: Number(proxy.port),
                type: proxyType
              },
              [proxyV2 ? "destination" : "target"]: {
                host: options.host,
                port: options.port
              },
              command: "connect"
            };
            if (connectionTimeout) {
              connectionOpts.timeout = connectionTimeout;
            }
            if (proxy.username || proxy.password) {
              const username = proxy.username || "";
              const password = proxy.password || "";
              if (proxyV2) {
                connectionOpts.proxy.userId = username;
                connectionOpts.proxy.password = password;
              } else if (proxyType === 4) {
                connectionOpts.userid = username;
              } else {
                connectionOpts.authentication = {
                  username,
                  password
                };
              }
            }
            socksClient.createConnection(connectionOpts, (err2, info) => {
              if (err2) {
                return callback(err2);
              }
              return callback(null, {
                connection: info.socket || info
              });
            });
          };
          if (net6.isIP(proxy.hostname)) {
            return connect(proxy.hostname);
          }
          return dns2.lookup(proxy.hostname, (err2, address) => {
            if (err2) {
              return callback(err2);
            }
            connect(address);
          });
        }
      }
      let err = new Error("Unknown proxy configuration");
      err.code = EPROXY;
      callback(err);
    };
  }
  /** @internal */
  _convertDataImages(mail, callback) {
    if (!this.options.attachDataUrls && !mail.data.attachDataUrls || !mail.data.html) {
      return callback();
    }
    mail.resolveContent(mail.data, "html", { disableFileAccess: mail.data.disableFileAccess, disableUrlAccess: mail.data.disableUrlAccess }, (err, html) => {
      if (err) {
        return callback(err);
      }
      let cidCounter = 0;
      html = (html || "").toString().replace(/(<img\b[^<>]{0,1024} src\s{0,20}=[\s"']{0,20})(data:([^;"'<>\s]{1,255});[^"'>\s]+)/gi, (match, prefix, dataUri, mimeType) => {
        const cid = crypto6.randomBytes(10).toString("hex") + "@localhost";
        if (!mail.data.attachments) {
          mail.data.attachments = [];
        }
        if (!Array.isArray(mail.data.attachments)) {
          mail.data.attachments = [].concat(mail.data.attachments || []);
        }
        mail.data.attachments.push({
          path: dataUri,
          cid,
          filename: "image-" + ++cidCounter + "." + detectExtension(mimeType)
        });
        return prefix + "cid:" + cid;
      });
      mail.data.html = html;
      callback();
    });
  }
  set(key, value) {
    return this.meta.set(key, value);
  }
  get(key) {
    return this.meta.get(key);
  }
};
var mailer_default = Mail;

// node_modules/nodemailer/dist/esm/smtp-pool/index.js
import { EventEmitter as EventEmitter4 } from "node:events";

// node_modules/nodemailer/dist/esm/smtp-connection/index.js
import { EventEmitter as EventEmitter2 } from "node:events";
import net7 from "node:net";
import tls2 from "node:tls";
import os2 from "node:os";
import crypto7 from "node:crypto";

// node_modules/nodemailer/dist/esm/smtp-connection/data-stream.js
import { Transform as Transform8 } from "node:stream";
var INSERT_LF = Buffer.from("\n");
var INSERT_LF_DOT = Buffer.from("\n.");
var INSERT_CR = Buffer.from("\r");
var INSERT_DOT = Buffer.from(".");
var DataStream = class extends Transform8 {
  constructor(options) {
    super(options);
    this.options = options || {};
    this.inByteCount = 0;
    this.outByteCount = 0;
    this.lastByte = false;
  }
  /**
   * Escapes dots
   * @internal
   */
  _transform(chunk, encoding, done) {
    const chunks = [];
    let chunklen = 0;
    let i, len, lastPos = 0;
    let buf;
    if (!chunk || !chunk.length) {
      return done();
    }
    if (typeof chunk === "string") {
      chunk = Buffer.from(chunk);
    }
    this.inByteCount += chunk.length;
    for (i = 0, len = chunk.length; i < len; i++) {
      const byte = chunk[i];
      const prev = i ? chunk[i - 1] : this.lastByte;
      let insert = false;
      if (prev === 13 && byte !== 10) {
        insert = byte === 46 ? INSERT_LF_DOT : INSERT_LF;
      } else if (byte === 10 && prev !== 13) {
        insert = INSERT_CR;
      } else if (byte === 46 && (prev === 10 || prev === false)) {
        insert = INSERT_DOT;
      }
      if (insert) {
        if (i > lastPos) {
          buf = chunk.slice(lastPos, i);
          chunks.push(buf);
          chunklen += buf.length;
        }
        chunks.push(insert);
        chunklen += insert.length;
        lastPos = i;
      }
    }
    if (chunks.length) {
      if (lastPos < chunk.length) {
        buf = chunk.slice(lastPos);
        chunks.push(buf);
        chunklen += buf.length;
      }
      this.outByteCount += chunklen;
      this.push(Buffer.concat(chunks, chunklen));
    } else {
      this.outByteCount += chunk.length;
      this.push(chunk);
    }
    this.lastByte = chunk[chunk.length - 1];
    done();
  }
  /**
   * Finalizes the stream with a dot on a single line
   * @internal
   */
  _flush(done) {
    let buf;
    if (this.lastByte === 10) {
      buf = Buffer.from(".\r\n");
    } else if (this.lastByte === 13) {
      buf = Buffer.from("\n.\r\n");
    } else {
      buf = Buffer.from("\r\n.\r\n");
    }
    this.outByteCount += buf.length;
    this.push(buf);
    done();
  }
};

// node_modules/nodemailer/dist/esm/smtp-connection/index.js
import { PassThrough as PassThrough4 } from "node:stream";

// node_modules/nodemailer/dist/esm/smtp-connection/server-message-id.js
var OUTLOOK_REPLY = /^250 2\.0\.0 OK (<[^<>\s]+\.prod\.outlook\.com>)/i;
var SES_REPLY = /^250 Ok ([0-9a-f]+(?:-[0-9a-f]+)+)$/i;
var AWS_REGION = /^[a-z]{2}(?:-[a-z]+)+-\d+$/;
function sesRegion(host) {
  const labels = host.toLowerCase().replace(/\.$/, "").split(".");
  const domain = labels.slice(-2).join(".");
  if (domain !== "amazonaws.com" && domain !== "awsapps.com") {
    return void 0;
  }
  return labels.slice(0, -2).find((label) => AWS_REGION.test(label));
}
function parseServerMessageId(response, host) {
  const reply = (response || "").toString().trim();
  const outlook = reply.match(OUTLOOK_REPLY);
  if (outlook) {
    return outlook[1];
  }
  const ses = reply.match(SES_REPLY);
  if (ses && host) {
    const region = sesRegion(host);
    if (region) {
      return "<" + ses[1].toLowerCase() + "@" + (region === "us-east-1" ? "email" : region) + ".amazonses.com>";
    }
  }
  return void 0;
}

// node_modules/nodemailer/dist/esm/smtp-connection/index.js
var CONNECTION_TIMEOUT = 2 * 60 * 1e3;
var SOCKET_TIMEOUT = 10 * 60 * 1e3;
var GREETING_TIMEOUT = 30 * 1e3;
var DNS_TIMEOUT = 30 * 1e3;
var CLOSE_TIMEOUT = 5 * 1e3;
var KEEPALIVE_DELAY = 30 * 1e3;
var TEARDOWN_NOOP = () => {
};
function shuffle(list) {
  const result = list.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
function timeoutError(message, timeoutType) {
  const err = new Error(message);
  err.timeoutType = timeoutType;
  return err;
}
var MAX_RESPONSE_SIZE = 1024 * 1024;
function decodeServerResponse(str) {
  if (!str) {
    return str;
  }
  const utf8 = Buffer.from(str, "binary").toString("utf8");
  return utf8.includes("\uFFFD") ? str : utf8;
}
function isPartialResponse(str) {
  return isPartialLine(str.slice(str.lastIndexOf("\n") + 1));
}
function isPartialLine(line) {
  return /^\d+-/.test(line);
}
function maskAuthCommand(cmd) {
  const match = (cmd || "").toString().match(/^AUTH\s+[^\s]+/i);
  if (!match) {
    return "/* secret */";
  }
  return match[0].length === cmd.length ? cmd : match[0] + " /* secret */";
}
var SMTPConnection = class extends EventEmitter2 {
  constructor(options) {
    super(options);
    this.id = crypto7.randomBytes(8).toString("base64").replace(/\W/g, "");
    this.stage = "init";
    this.options = options || {};
    if (this.options.requireTLS && (this.options.ignoreTLS || this.options.opportunisticTLS)) {
      this.options = Object.assign({}, this.options, { ignoreTLS: false, opportunisticTLS: false });
    }
    this.secureConnection = !!this.options.secure;
    this.alreadySecured = !!this.options.secured;
    this.port = Number(this.options.port) || (this.secureConnection ? 465 : 587);
    this.host = this.options.host || "localhost";
    this.servername = this.options.servername ? this.options.servername : !net7.isIP(this.host) ? this.host : false;
    this.allowInternalNetworkInterfaces = this.options.allowInternalNetworkInterfaces || false;
    if (typeof this.options.secure === "undefined" && this.port === 465) {
      this.secureConnection = true;
    }
    this.name = (this.options.name || this._getHostname()).toString().replace(/[\r\n]+/g, "");
    this.logger = getLogger(this.options, {
      component: this.options.component || "smtp-connection",
      sid: this.id
    });
    this.customAuth = /* @__PURE__ */ new Map();
    for (const key of Object.keys(this.options.customAuth || {})) {
      const mapKey = (key || "").toString().trim().toUpperCase();
      if (mapKey) {
        this.customAuth.set(mapKey, this.options.customAuth[key]);
      }
    }
    this.version = version;
    this.authenticated = false;
    this.destroyed = false;
    this.secure = !!this.secureConnection;
    this._remainder = "";
    this._responseQueue = [];
    this._responsePartial = false;
    this.lastServerResponse = false;
    this._socket = false;
    this._supportedAuth = [];
    this.allowsAuth = false;
    this._envelope = false;
    this._supportedExtensions = [];
    this._maxAllowedSize = 0;
    this._responseActions = [];
    this._recipientQueue = [];
    this._phaseTimer = false;
    this._plaintextEhlo = false;
    this._destroyed = false;
    this._closing = false;
    this._currentDataStream = false;
    this._pendingSend = false;
    this._connectCallback = false;
    this._onSocketData = (chunk) => this._onData(chunk);
    this._onSocketError = (error3) => this._onError(error3, "ESOCKET", false, "CONN");
    this._onSocketClose = () => this._onClose();
    this._onSocketEnd = () => this._onEnd();
    this._onSocketTimeout = () => this._onTimeout();
    this._onConnectionSocketError = (err) => this._onError(err, "ESOCKET", false, "CONN");
  }
  /**
   * Creates a connection to a SMTP server and sets up connection
   * listener
   */
  connect(connectCallback) {
    if (this._connectCalled && !this._destroyed) {
      const err = this._formatError("Cannot connect - connect() was already called for this connection", "ECONNECTION", false, "API");
      if (typeof connectCallback === "function") {
        setImmediate(() => connectCallback(err));
        return;
      }
      this.logger.warn({ tnx: "smtp" }, "%s", err.message);
      return;
    }
    this._connectCalled = true;
    if (typeof connectCallback === "function") {
      this._connectCallback = connectCallback;
      this.once("connect", () => {
        this._connectCallback = false;
        this.logger.debug({
          tnx: "smtp"
        }, "SMTP handshake finished");
        connectCallback();
      });
      const isDestroyedMessage = this._isDestroyedMessage("connect");
      if (isDestroyedMessage) {
        return connectCallback(this._formatError(isDestroyedMessage, "ECONNECTION", false, "CONN"));
      }
    }
    const connectionTimeout = this.options.connectionTimeout || CONNECTION_TIMEOUT;
    this._connectionDeadline = (this._connectStartedAt || Date.now()) + connectionTimeout;
    let opts = {
      port: this.port,
      host: this.host,
      allowInternalNetworkInterfaces: this.allowInternalNetworkInterfaces,
      timeout: Math.min(this.options.dnsTimeout || DNS_TIMEOUT, connectionTimeout)
    };
    if (this.options.localAddress) {
      opts.localAddress = this.options.localAddress;
    }
    if (this.options.connection) {
      this._socket = this.options.connection;
      this._setupConnectionHandlers();
      if (this.secureConnection && !this.alreadySecured) {
        setImmediate(() => this._upgradeConnection((err) => {
          if (err) {
            this._onError(new Error("Error initiating TLS - " + (err.message || err)), "ETLS", false, "CONN");
            return;
          }
          this._onConnect();
        }));
      } else {
        setImmediate(() => this._onConnect());
      }
      return;
    } else if (this.options.socket) {
      this._socket = this.options.socket;
      return this._resolveAndConnect(opts, (_resolved) => {
        try {
          this._socket.connect(this.port, this.host, () => {
            if (this.secureConnection && !this.alreadySecured) {
              return this._upgradeConnection((err) => {
                if (err) {
                  this._onError(new Error("Error initiating TLS - " + (err.message || err)), "ETLS", false, "CONN");
                  return;
                }
                this._onConnect();
              });
            }
            this._onConnect();
          });
          this._setupConnectionHandlers();
        } catch (E) {
          setImmediate(() => this._onError(E, "ECONNECTION", false, "CONN"));
          return;
        }
      });
    } else {
      if (this.secureConnection) {
        Object.assign(opts, this.options.tls || {});
        if (this.servername && !opts.servername) {
          opts.servername = this.servername;
        }
      }
      return this._resolveAndConnect(opts, (resolved) => {
        let addresses = resolved._addresses || [];
        if (opts.localAddress) {
          const localFamily = net7.isIPv6(opts.localAddress) ? 6 : 4;
          const sameFamily = addresses.filter((addr) => net7.isIP(addr) === localFamily);
          addresses = sameFamily.length ? sameFamily : addresses;
        }
        if (addresses.length > 1) {
          const ipv6 = addresses.filter((addr) => net7.isIPv6(addr));
          const ipv4 = addresses.filter((addr) => !net7.isIPv6(addr));
          const ordered = shuffle(ipv6).concat(shuffle(ipv4));
          opts.host = this.host;
          opts.autoSelectFamily = true;
          if (!ipv6.length || !ipv4.length) {
            const remaining = this._connectionDeadline - Date.now();
            opts.autoSelectFamilyAttemptTimeout = Math.max(Math.floor(remaining / ordered.length), 10);
          }
          opts.lookup = ((hostname, lookupOptions, callback) => {
            if (lookupOptions && lookupOptions.all) {
              const all = ordered.map((address) => ({ address, family: net7.isIPv6(address) ? 6 : 4 }));
              return setImmediate(() => callback(null, all));
            }
            setImmediate(() => callback(null, ordered[0], net7.isIPv6(ordered[0]) ? 6 : 4));
          });
        } else if (addresses.length) {
          opts.host = addresses[0];
        }
        this._connectToHost(opts, this.secureConnection);
      });
    }
  }
  /**
   * Resolves the hostname and applies resolved values to opts,
   * then calls the provided callback with the resolved data
   *
   * @param opts Connection options (modified in place)
   * @param callback Called with resolved data on success
   * @internal
   */
  _resolveAndConnect(opts, callback) {
    return resolveHostname(opts, (err, resolved) => {
      if (err) {
        return setImmediate(() => this._onError(err, "EDNS", false, "CONN"));
      }
      this.logger.debug({
        tnx: "dns",
        source: opts.host,
        resolved: resolved.host,
        cached: !!resolved.cached
      }, "Resolved %s as %s [cache %s]", opts.host, resolved.host, resolved.cached ? "hit" : "miss");
      for (const key of Object.keys(resolved)) {
        if (key.charAt(0) !== "_" && resolved[key]) {
          opts[key] = resolved[key];
        }
      }
      callback(resolved);
    });
  }
  /**
   * Attempts to connect to the specified host address
   *
   * @param opts Connection options
   * @param secure Whether to use TLS
   * @internal
   */
  _connectToHost(opts, secure) {
    if (this._destroyed || this._closing) {
      return;
    }
    const connectFn = secure ? tls2.connect : net7.connect;
    try {
      this._socket = connectFn(opts, () => this._onConnect());
      this._setupConnectionHandlers();
    } catch (E) {
      setImmediate(() => this._onError(E, "ECONNECTION", false, "CONN"));
      return;
    }
  }
  /**
   * Sets up connection timeout and error handlers
   * @internal
   */
  _setupConnectionHandlers() {
    this._startPhase(Math.max((this._connectionDeadline || Date.now()) - Date.now(), 0), timeoutError("Connection timeout", "CONNECT_TIMEOUT"));
    this._socket.on("error", this._onConnectionSocketError);
  }
  /**
   * Starts the timer of a connection phase: connecting, waiting for the greeting or a TLS
   * upgrade. The phases follow one another, so starting one ends the one before
   *
   * @param timeout Time the phase may take
   * @param err Error to fail with when it takes longer
   * @internal
   */
  _startPhase(timeout, err) {
    this._clearPhase();
    this._phaseTimer = setTimeout(() => {
      this._phaseTimer = false;
      this._onError(err, "ETIMEDOUT", false, "CONN");
    }, timeout);
  }
  /**
   * Time the greeting or a STARTTLS upgrade may take: greetingTimeout, cut short by what is left
   * of connectionTimeout
   *
   * @internal
   */
  _remainingSetupTime() {
    return Math.min(this.options.greetingTimeout || GREETING_TIMEOUT, Math.max((this._connectionDeadline || Infinity) - Date.now(), 1));
  }
  /** @internal */
  _clearPhase() {
    clearTimeout(this._phaseTimer);
    this._phaseTimer = false;
  }
  /**
   * Sends QUIT
   */
  quit() {
    this._sendCommand("QUIT");
    this._responseActions.push(this.close);
  }
  /**
   * Closes the connection to the server
   */
  close() {
    this._clearPhase();
    this._responseActions = [];
    if (this._closing) {
      return;
    }
    this._closing = true;
    const closeMethod = this.stage === "init" ? "destroy" : "end";
    this.logger.debug({
      tnx: "smtp"
    }, 'Closing connection to the server using "%s"', closeMethod);
    const socket = this._socket && this._socket.socket || this._socket;
    if (this._currentDataStream) {
      try {
        this._currentDataStream.unpipe(this._socket);
      } catch (_E) {
      }
      this._currentDataStream = false;
    }
    if (this._pendingSend) {
      const { stream, onStreamError } = this._pendingSend;
      if (stream) {
        stream.removeListener("error", onStreamError);
        stream.on("error", TEARDOWN_NOOP);
        stream.destroy();
      }
      this._pendingSend = false;
    }
    if (socket && !socket.destroyed) {
      try {
        socket.setTimeout(0);
        socket.removeListener("data", this._onSocketData);
        socket.removeListener("timeout", this._onSocketTimeout);
        socket.removeListener("close", this._onSocketClose);
        socket.removeListener("end", this._onSocketEnd);
        socket.removeListener("error", this._onSocketError);
        socket.removeListener("error", this._onConnectionSocketError);
        socket.on("error", TEARDOWN_NOOP);
        socket[closeMethod]();
        if (closeMethod === "end") {
          const closeTimer = setTimeout(() => socket.destroy(), CLOSE_TIMEOUT);
          if (typeof closeTimer.unref === "function") {
            closeTimer.unref();
          }
          socket.once("close", () => clearTimeout(closeTimer));
        }
      } catch (_E) {
      }
    }
    this._destroy();
  }
  /**
   * Authenticate user
   */
  login(authData, callback) {
    const isDestroyedMessage = this._isDestroyedMessage("login");
    if (isDestroyedMessage) {
      return callback(this._formatError(isDestroyedMessage, "ECONNECTION", false, "API"));
    }
    this._auth = authData || {};
    this._authMethod = (this._auth.method || "").toString().trim().toUpperCase() || false;
    const canUseXOAuth2 = !!this._auth.oauth2 || this.customAuth.has("XOAUTH2");
    if (!this._authMethod && this._auth.oauth2 && !this._auth.credentials) {
      this._authMethod = "XOAUTH2";
    } else if (!this._authMethod || this._authMethod === "XOAUTH2" && !this._auth.oauth2) {
      const supported = this._supportedAuth.find((method) => method !== "XOAUTH2" || canUseXOAuth2);
      this._authMethod = (supported || "PLAIN").toUpperCase().trim();
    }
    if ((this._authMethod !== "XOAUTH2" || this.customAuth.has("XOAUTH2")) && (!this._auth.credentials || !this._auth.credentials.user || !this._auth.credentials.pass)) {
      if (this._auth.user && this._auth.pass || this.customAuth.has(this._authMethod)) {
        this._auth.credentials = {
          user: this._auth.user,
          pass: this._auth.pass,
          options: this._auth.options
        };
      } else {
        return callback(this._formatError('Missing credentials for "' + this._authMethod + '"', "EAUTH", false, "API"));
      }
    }
    if (this.customAuth.has(this._authMethod)) {
      const handler2 = this.customAuth.get(this._authMethod);
      let lastResponse;
      let returned = false;
      const resolve3 = () => {
        if (returned) {
          return;
        }
        returned = true;
        this.logger.info({
          tnx: "smtp",
          username: this._auth.user,
          action: "authenticated",
          method: this._authMethod
        }, "User %s authenticated", JSON.stringify(this._auth.user));
        this.authenticated = true;
        callback(null, true);
      };
      const reject = (err) => {
        if (returned) {
          return;
        }
        returned = true;
        callback(this._formatError(err, "EAUTH", lastResponse, "AUTH " + this._authMethod));
      };
      const sendCommand = (cmd, done) => {
        let promise;
        if (!done) {
          promise = new Promise((resolve4, reject2) => {
            done = callbackPromise(resolve4, reject2);
          });
        }
        this._responseActions.push((str) => {
          lastResponse = str;
          let codes = str.match(/^(\d+)(?:\s(\d+\.\d+\.\d+))?\s/);
          let data = {
            command: cmd,
            response: str
          };
          if (codes) {
            data.status = Number(codes[1]) || 0;
            if (codes[2]) {
              data.code = codes[2];
            }
            data.text = str.substr(codes[0].length);
          } else {
            data.text = str;
            data.status = 0;
          }
          done(null, data);
        });
        setImmediate(() => this._sendCommand(cmd, maskAuthCommand(cmd)));
        return promise;
      };
      const handlerResponse = handler2({
        auth: this._auth,
        method: this._authMethod,
        extensions: [].concat(this._supportedExtensions),
        authMethods: [].concat(this._supportedAuth),
        maxAllowedSize: this._maxAllowedSize || false,
        sendCommand,
        resolve: resolve3,
        reject
      });
      if (handlerResponse && typeof handlerResponse.catch === "function") {
        handlerResponse.then(resolve3).catch(reject);
      }
      return;
    }
    switch (this._authMethod) {
      case "XOAUTH2":
        this._handleXOauth2Token(false, callback);
        return;
      case "LOGIN":
        this._responseActions.push((str) => {
          this._actionAUTH_LOGIN_USER(str, callback);
        });
        this._sendCommand("AUTH LOGIN");
        return;
      case "PLAIN":
        this._responseActions.push((str) => {
          this._actionAUTHComplete(str, callback);
        });
        this._sendCommand(
          "AUTH PLAIN " + Buffer.from(
            //this._auth.user+'\u0000'+
            "\0" + // skip authorization identity as it causes problems with some servers
            this._auth.credentials.user + "\0" + this._auth.credentials.pass,
            "utf-8"
          ).toString("base64"),
          // log entry without passwords
          "AUTH PLAIN " + Buffer.from(
            //this._auth.user+'\u0000'+
            "\0" + // skip authorization identity as it causes problems with some servers
            this._auth.credentials.user + "\0/* secret */",
            "utf-8"
          ).toString("base64")
        );
        return;
      case "CRAM-MD5":
        this._responseActions.push((str) => {
          this._actionAUTH_CRAM_MD5(str, callback);
        });
        this._sendCommand("AUTH CRAM-MD5");
        return;
    }
    return callback(this._formatError('Unknown authentication method "' + this._authMethod + '"', "EAUTH", false, "API"));
  }
  /**
   * Sends a message
   *
   * @param envelope Envelope object, {from: addr, to: [addr]}
   * @param message String, Buffer or a Stream
   * @param done Callback to return once sending is completed
   */
  send(envelope, message, done) {
    let returned = false;
    const callback = (err, info) => {
      if (returned) {
        return;
      }
      returned = true;
      if (this._pendingSend && this._pendingSend.callback === callback) {
        this._pendingSend = false;
      }
      done(err, info);
    };
    if (!message) {
      return callback(this._formatError("Empty message", "EMESSAGE", false, "API"));
    }
    const isDestroyedMessage = this._isDestroyedMessage("send message");
    if (isDestroyedMessage) {
      return callback(this._formatError(isDestroyedMessage, "ECONNECTION", false, "API"));
    }
    if (this._maxAllowedSize && envelope.size > this._maxAllowedSize) {
      setImmediate(() => {
        callback(this._formatError("Message size larger than allowed " + this._maxAllowedSize, "EMESSAGE", false, "MAIL FROM"));
      });
      return;
    }
    const pendingSend = {
      callback,
      stream: false,
      onStreamError: (err) => callback(this._formatError(err, "ESTREAM", false, "API"))
    };
    if (typeof message.on === "function") {
      pendingSend.stream = message;
      pendingSend.stream.on("error", pendingSend.onStreamError);
    }
    this._pendingSend = pendingSend;
    const startTime = Date.now();
    this._setEnvelope(envelope, (err, info) => {
      if (err) {
        if (typeof message.destroy === "function") {
          message.destroy();
        }
        return callback(err);
      }
      const envelopeTime = Date.now();
      const stream = this._createSendStream((err2, str) => {
        if (err2) {
          return callback(err2);
        }
        const result = info;
        result.envelopeTime = envelopeTime - startTime;
        result.messageTime = Date.now() - envelopeTime;
        result.messageSize = stream.outByteCount;
        result.response = str;
        const serverMessageId = parseServerMessageId(result.response, this.options.host);
        if (serverMessageId) {
          result.serverMessageId = serverMessageId;
        }
        const rejectedErrors = this._envelope?.rejectedErrors;
        if (!result.rejectedErrors && rejectedErrors && rejectedErrors.length) {
          result.rejectedErrors = rejectedErrors;
        }
        return callback(null, result);
      });
      if (typeof message.pipe === "function") {
        message.pipe(stream);
      } else {
        stream.write(message);
        stream.end();
      }
    });
  }
  /**
   * Resets connection state
   *
   * @param callback Callback to return once connection is reset
   */
  reset(callback) {
    const isDestroyedMessage = this._isDestroyedMessage("reset");
    if (isDestroyedMessage) {
      return callback(this._formatError(isDestroyedMessage, "ECONNECTION", false, "API"));
    }
    this._sendCommand("RSET");
    this._responseActions.push((str) => {
      if (str.charAt(0) !== "2") {
        return callback(this._formatError("Could not reset session state. response=" + str, "EPROTOCOL", str, "RSET"));
      }
      this._envelope = false;
      return callback(null, true);
    });
  }
  /**
   * Connection listener that is run when the connection to
   * the server is opened
   *
   * @event
   * @internal
   */
  _onConnect() {
    const socket = this._socket;
    this._clearPhase();
    this.logger.info({
      tnx: "network",
      localAddress: socket.localAddress,
      localPort: socket.localPort,
      remoteAddress: socket.remoteAddress,
      remotePort: socket.remotePort
    }, "%s established to %s:%s", this.secure ? "Secure connection" : "Connection", socket.remoteAddress, socket.remotePort);
    if (this._destroyed) {
      this.close();
      return;
    }
    this.stage = "connected";
    socket.removeListener("data", this._onSocketData);
    socket.removeListener("timeout", this._onSocketTimeout);
    socket.removeListener("close", this._onSocketClose);
    socket.removeListener("end", this._onSocketEnd);
    socket.removeListener("error", this._onConnectionSocketError);
    socket.removeListener("error", this._onSocketError);
    socket.on("error", this._onSocketError);
    socket.on("data", this._onSocketData);
    socket.once("close", this._onSocketClose);
    socket.once("end", this._onSocketEnd);
    socket.setTimeout(this.options.socketTimeout || SOCKET_TIMEOUT);
    socket.on("timeout", this._onSocketTimeout);
    if (typeof socket.setKeepAlive === "function") {
      socket.setKeepAlive(true, KEEPALIVE_DELAY);
    }
    if (typeof socket.setNoDelay === "function") {
      socket.setNoDelay(true);
    }
    this._startPhase(this._remainingSetupTime(), timeoutError("Greeting never received", "GREETING_TIMEOUT"));
    this._responseActions.push(this._actionGreeting);
    socket.resume();
  }
  /**
   * Ends the session after a 421 reply. The replies queued for commands sent along with the
   * answered one are not going to come, so the message in flight is failed here
   *
   * @param str The 421 reply
   * @internal
   */
  _onServerClosing(str) {
    if (this._destroyed) {
      return;
    }
    const pendingSend = this._pendingSend;
    const envelope = this._envelope;
    this._responseActions = [];
    this.close();
    if (pendingSend) {
      pendingSend.callback(envelope && envelope.mailError || this._formatError("Server closed the connection", "ECONNECTION", str, "CONN"));
    }
  }
  /**
   * 'data' listener for data coming from the server
   *
   * @event
   * @param chunk Data chunk coming from the server
   * @internal
   */
  _onData(chunk) {
    if (this._destroyed || !chunk || !chunk.length) {
      return;
    }
    const maxResponseSize = this.options.maxResponseSize || MAX_RESPONSE_SIZE;
    const data = chunk.toString("binary");
    if (!data.includes("\n")) {
      this._remainder += data;
      if (this._remainder.length > maxResponseSize) {
        return this._onResponseTooLarge();
      }
      return;
    }
    const lines = (this._remainder + data).split(/\r?\n/);
    this._remainder = lines.pop();
    for (let i = 0, len = lines.length; i < len; i++) {
      if (this._responsePartial) {
        this._responseQueue[this._responseQueue.length - 1] += "\n" + lines[i];
      } else {
        this._responseQueue.push(lines[i]);
      }
      this._responsePartial = isPartialLine(lines[i]);
      if (this._responsePartial && this._responseQueue[this._responseQueue.length - 1].length > maxResponseSize) {
        return this._onResponseTooLarge();
      }
    }
    if (this._remainder.length > maxResponseSize) {
      return this._onResponseTooLarge();
    }
    if (this._responsePartial) {
      return;
    }
    this._processResponse();
  }
  /**
   * Drops a connection whose peer keeps extending a reply it never completes, releasing
   * whatever was buffered for that reply
   * @internal
   */
  _onResponseTooLarge() {
    this._remainder = "";
    this._responseQueue = [];
    this._responsePartial = false;
    this._onError(new Error("Server response exceeds maximum allowed size"), "EPROTOCOL", false, "CONN");
  }
  /**
   * 'error' listener for the socket
   *
   * @event
   * @param err Error object
   * @param type Error name
   * @param data Server response that triggered the error, false if there is none
   * @param command SMTP command that was in flight
   * @internal
   */
  _onError(err, type, data, command) {
    this._clearPhase();
    if (this._destroyed) {
      return;
    }
    err = this._formatError(err, type, data, command);
    if (isTransientError(err)) {
      this.logger.warn({ tnx: "smtp", err }, "%s", err.message);
    } else {
      this.logger.error({ tnx: "smtp", err }, "%s", err.message);
    }
    const pendingSend = this._pendingSend;
    this.emit("error", err);
    this.close();
    if (pendingSend) {
      pendingSend.callback(err);
    }
  }
  /** @internal */
  _formatError(message, type, response, command) {
    let err;
    if (/Error\]$/i.test(Object.prototype.toString.call(message))) {
      err = message;
    } else {
      err = new Error(message);
    }
    if (type && type !== "Error" && err.code !== ERR_ACCESS_DENIED) {
      if (err.code && err.code !== type && !err.originalCode) {
        err.originalCode = err.code;
      }
      err.code = type;
    }
    if (response) {
      err.response = response;
      err.message += ": " + response;
    }
    const responseCode = typeof response === "string" && Number((response.match(/^\d+/) || [])[0]) || false;
    if (responseCode) {
      err.responseCode = responseCode;
      err.permanent = isPermanentResponseCode(responseCode);
    }
    if (command) {
      err.command = command;
    }
    return err;
  }
  /**
   * 'close' listener for the socket
   *
   * @event
   * @internal
   */
  _onClose() {
    let serverResponse = false;
    if (this._remainder && this._remainder.trim()) {
      this.lastServerResponse = serverResponse = decodeServerResponse(this._remainder.trim());
      if (this.options.debug || this.options.transactionLog) {
        this.logger.debug({
          tnx: "server"
        }, serverResponse);
      }
    }
    this.logger.info({
      tnx: "network"
    }, "Connection closed");
    const failureResponse = typeof serverResponse === "string" && /^[45]\d{2}[ -]/.test(serverResponse) ? serverResponse : false;
    if (this.upgrading && !this._destroyed) {
      return this._onError(new Error("Connection closed unexpectedly"), "ETLS", failureResponse, "CONN");
    }
    if (!failureResponse && this._responseActions[0] === this._actionGreeting && this._connectCallback && !this._destroyed) {
      const connectCallback = this._connectCallback;
      this._connectCallback = false;
      const err = this._formatError(new Error("Connection closed unexpectedly"), "ECONNECTION", false, "CONN");
      this.logger.warn({ tnx: "network" }, err.message);
      connectCallback(err);
      this.close();
      return;
    }
    if (!failureResponse && this.stage === "connected" && !this._responseActions.length && !this._pendingSend && !this._destroyed && !this._closing) {
      this.logger.info({
        tnx: "network"
      }, "Server closed the idle connection");
      return this._destroy();
    }
    if (failureResponse || this._responseActions[0] !== this.close && !this._destroyed) {
      return this._onError(new Error("Connection closed unexpectedly"), "ECONNECTION", failureResponse, "CONN");
    }
    this._destroy();
  }
  /**
   * 'end' listener for the socket
   *
   * @event
   * @internal
   */
  _onEnd() {
    if (this._socket && !this._socket.destroyed) {
      this._socket.end();
    }
  }
  /**
   * 'timeout' listener for the socket
   *
   * @event
   * @internal
   */
  _onTimeout() {
    return this._onError(timeoutError("Timeout", "SOCKET_TIMEOUT"), "ETIMEDOUT", false, "CONN");
  }
  /**
   * Destroys the client, emits 'end'
   * @internal
   */
  _destroy() {
    if (this._destroyed) {
      return;
    }
    this._destroyed = true;
    this.destroyed = true;
    this._clearPhase();
    this.emit("end");
  }
  /**
   * Upgrades the connection to TLS
   *
   * @param callback Callback function to run when the connection
   *        has been secured
   * @internal
   */
  _upgradeConnection(callback) {
    const discarded = this._remainder.length + this._responseQueue.reduce((total, response) => total + response.length, 0);
    if (discarded) {
      this.logger.warn({
        tnx: "smtp",
        discarded
      }, "Discarded %s bytes received in plaintext after the STARTTLS response", discarded);
    }
    this._plaintextEhlo = false;
    this._remainder = "";
    this._responseQueue = [];
    this._responsePartial = false;
    const socketPlain = this._socket;
    socketPlain.removeListener("data", this._onSocketData);
    socketPlain.removeListener("timeout", this._onSocketTimeout);
    socketPlain.setTimeout(0);
    const opts = Object.assign({
      socket: socketPlain,
      host: this.host
    }, this.options.tls || {});
    if (this.servername && !opts.servername) {
      opts.servername = this.servername;
    }
    const removePlainSocketListeners = () => {
      socketPlain.removeListener("close", this._onSocketClose);
      socketPlain.removeListener("end", this._onSocketEnd);
      socketPlain.removeListener("error", this._onSocketError);
      socketPlain.removeListener("error", this._onConnectionSocketError);
    };
    this.upgrading = true;
    this._startPhase(this._remainingSetupTime(), timeoutError("TLS handshake timed out", "UPGRADE_TIMEOUT"));
    try {
      this._socket = tls2.connect(opts, () => {
        this._clearPhase();
        this.secure = true;
        this.upgrading = false;
        this._socket.on("data", this._onSocketData);
        removePlainSocketListeners();
        return callback(null, true);
      });
    } catch (err) {
      this._clearPhase();
      removePlainSocketListeners();
      return callback(err);
    }
    this._socket.on("error", this._onSocketError);
    this._socket.once("close", this._onSocketClose);
    this._socket.once("end", this._onSocketEnd);
    this._socket.setTimeout(this.options.socketTimeout || SOCKET_TIMEOUT);
    this._socket.on("timeout", this._onSocketTimeout);
    socketPlain.resume();
  }
  /**
   * Processes queued responses from the server
   * @internal
   */
  _processResponse() {
    if (!this._responseQueue.length) {
      return false;
    }
    const raw = (this._responseQueue.shift() || "").toString();
    if (!raw.trim()) {
      setImmediate(() => this._processResponse());
      return;
    }
    if (isPartialResponse(raw)) {
      this._responseQueue.unshift(raw);
      return;
    }
    const str = this.lastServerResponse = decodeServerResponse(raw);
    if (this.options.debug || this.options.transactionLog) {
      this.logger.debug({
        tnx: "server"
      }, str.replace(/\r?\n$/, ""));
    }
    const action = this._responseActions.shift();
    const closing = /^421[ -]/.test(str);
    if (typeof action === "function") {
      action.call(this, str);
      if (closing) {
        return this._onServerClosing(str);
      }
      setImmediate(() => this._processResponse());
    } else if (closing && !this._pendingSend && this.stage === "connected") {
      this.logger.info({
        tnx: "smtp"
      }, "Server closed the idle connection: %s", str);
      this.close();
    } else {
      return this._onError(new Error("Unexpected Response"), "EPROTOCOL", str, "CONN");
    }
  }
  /**
   * Send a command to the server, append \r\n
   *
   * @param str String to be sent to the server
   * @param logStr Optional string to be used for logging instead of the actual string
   * @internal
   */
  _sendCommand(str, logStr) {
    if (this._destroyed) {
      return;
    }
    const socket = this._socket;
    if (socket.destroyed) {
      return this.close();
    }
    if (this.options.debug || this.options.transactionLog) {
      this.logger.debug({
        tnx: "client"
      }, (logStr || str || "").toString().replace(/\r?\n$/, ""));
    }
    socket.write(Buffer.from(str + "\r\n", "utf-8"));
  }
  /**
   * Initiates a new message by submitting envelope data, starting with
   * MAIL FROM: command
   *
   * @param envelope Envelope object in the form of
   *        {from:'...', to:['...']}
   *        or
   *        {from:{address:'...',name:'...'}, to:[address:'...',name:'...']}
   * @param callback Callback to run once the envelope is processed
   * @internal
   */
  _setEnvelope(envelope, callback) {
    const args = [];
    let useSmtpUtf8 = false;
    this._envelope = envelope || {};
    this._envelope.from = (this._envelope.from && this._envelope.from.address || this._envelope.from || "").toString().trim();
    this._envelope.to = [].concat(this._envelope.to || []).map((to) => (to && to.address || to || "").toString().trim());
    if (!this._envelope.to.length) {
      return callback(this._formatError("No recipients defined", "EENVELOPE", false, "API"));
    }
    if (this._envelope.from && /[\r\n<>]/.test(this._envelope.from)) {
      return callback(this._formatError("Invalid sender " + JSON.stringify(this._envelope.from), "EENVELOPE", false, "API"));
    }
    if (/[\x80-\uFFFF]/.test(this._envelope.from)) {
      useSmtpUtf8 = true;
    }
    for (let i = 0, len = this._envelope.to.length; i < len; i++) {
      if (!this._envelope.to[i] || /[\r\n<>]/.test(this._envelope.to[i])) {
        return callback(this._formatError("Invalid recipient " + JSON.stringify(this._envelope.to[i]), "EENVELOPE", false, "API"));
      }
      if (/[\x80-\uFFFF]/.test(this._envelope.to[i])) {
        useSmtpUtf8 = true;
      }
    }
    this._envelope.rcptQueue = [].concat(this._envelope.to || []);
    this._envelope.rejected = [];
    this._envelope.rejectedErrors = [];
    this._envelope.accepted = [];
    if (this._envelope.dsn) {
      try {
        this._envelope.dsn = this._setDsnEnvelope(this._envelope.dsn);
      } catch (err) {
        return callback(this._formatError("Invalid DSN " + err.message, "EENVELOPE", false, "API"));
      }
    }
    if (this._envelope.requireTLSExtensionEnabled) {
      if (!this.secure) {
        return callback(this._formatError("REQUIRETLS can only be used over TLS connections (RFC 8689)", "EREQUIRETLS", false, "MAIL FROM"));
      }
      if (!this._supportedExtensions.includes("REQUIRETLS")) {
        return callback(this._formatError("Server does not support REQUIRETLS extension (RFC 8689)", "EREQUIRETLS", false, "MAIL FROM"));
      }
    }
    this._envelope.pipelined = this._supportedExtensions.includes("PIPELINING");
    this._responseActions.push((str) => {
      this._actionMAIL(str, callback);
    });
    if (useSmtpUtf8 && this._supportedExtensions.includes("SMTPUTF8")) {
      args.push("SMTPUTF8");
      this._usingSmtpUtf8 = true;
    }
    if (this._envelope.use8BitMime && this._supportedExtensions.includes("8BITMIME")) {
      args.push("BODY=8BITMIME");
      this._using8BitMime = true;
    }
    if (this._envelope.size && this._supportedExtensions.includes("SIZE")) {
      const sizeValue = Number(this._envelope.size) || 0;
      if (sizeValue > 0) {
        args.push("SIZE=" + sizeValue);
      }
    }
    if (this._envelope.dsn && this._supportedExtensions.includes("DSN")) {
      if (this._envelope.dsn.ret) {
        args.push("RET=" + encodeXText(this._envelope.dsn.ret));
      }
      if (this._envelope.dsn.envid) {
        args.push("ENVID=" + encodeXText(this._envelope.dsn.envid));
      }
    }
    if (this._envelope.requireTLSExtensionEnabled) {
      args.push("REQUIRETLS");
    }
    const mailFrom = "MAIL FROM:<" + this._envelope.from + ">" + (args.length ? " " + args.join(" ") : "");
    this._recipientQueue = [];
    if (!this._envelope.pipelined) {
      this._sendCommand(mailFrom);
      return;
    }
    const socket = this._socket;
    socket.cork();
    this._sendCommand(mailFrom);
    while (this._envelope.rcptQueue.length) {
      this._sendRcpt(this._envelope.rcptQueue.shift(), callback);
    }
    this._responseActions.push((str) => {
      this._actionDATA(str, callback);
    });
    this._sendCommand("DATA");
    socket.uncork();
  }
  /**
   * Sends RCPT TO for a recipient and queues the handler for the reply
   *
   * @param recipient Recipient address
   * @param callback Callback to run once the envelope is processed
   * @internal
   */
  _sendRcpt(recipient, callback) {
    this._recipientQueue.push(recipient);
    this._responseActions.push((str) => {
      this._actionRCPT(str, callback);
    });
    this._sendCommand("RCPT TO:<" + recipient + ">" + this._getDsnRcptToArgs());
  }
  /** @internal */
  _setDsnEnvelope(params) {
    let ret = (params.ret || params.return || "").toString().toUpperCase() || null;
    if (ret) {
      switch (ret) {
        case "HDRS":
        case "HEADERS":
          ret = "HDRS";
          break;
        case "FULL":
        case "BODY":
          ret = "FULL";
          break;
      }
    }
    if (ret && !["FULL", "HDRS"].includes(ret)) {
      throw new Error("ret: " + JSON.stringify(ret));
    }
    const envid = (params.envid || params.id || "").toString() || null;
    let notify = params.notify || null;
    if (notify) {
      if (typeof notify === "string") {
        notify = notify.split(",");
      }
      notify = notify.map((n) => n.trim().toUpperCase());
      const validNotify = ["NEVER", "SUCCESS", "FAILURE", "DELAY"];
      const invalidNotify = notify.filter((n) => !validNotify.includes(n));
      if (invalidNotify.length || notify.length > 1 && notify.includes("NEVER")) {
        throw new Error("notify: " + JSON.stringify(notify.join(",")));
      }
      notify = notify.join(",");
    }
    let orcpt = (params.recipient || params.orcpt || "").toString() || null;
    if (orcpt && orcpt.indexOf(";") < 0) {
      orcpt = "rfc822;" + orcpt;
    }
    return {
      ret,
      envid,
      notify,
      orcpt
    };
  }
  /** @internal */
  _getDsnRcptToArgs() {
    const envelope = this._envelope;
    const args = [];
    if (envelope.dsn && this._supportedExtensions.includes("DSN")) {
      if (envelope.dsn.notify) {
        args.push("NOTIFY=" + encodeXText(envelope.dsn.notify));
      }
      if (envelope.dsn.orcpt) {
        args.push("ORCPT=" + encodeXText(envelope.dsn.orcpt));
      }
    }
    return args.length ? " " + args.join(" ") : "";
  }
  /** @internal */
  _createSendStream(callback) {
    const envelope = this._envelope;
    const dataStream = new DataStream();
    if (this.options.lmtp) {
      envelope.accepted.forEach((recipient, i) => {
        const final = i === envelope.accepted.length - 1;
        this._responseActions.push((str) => {
          this._actionLMTPStream(recipient, final, str, callback);
        });
      });
    } else {
      this._responseActions.push((str) => {
        this._actionSMTPStream(str, callback);
      });
    }
    this._currentDataStream = dataStream;
    dataStream.pipe(this._socket, {
      end: false
    });
    if (this.options.debug) {
      const logStream = new PassThrough4();
      logStream.on("readable", () => {
        let chunk;
        while (chunk = logStream.read()) {
          this.logger.debug({
            tnx: "message"
          }, chunk.toString("binary").replace(/\r?\n$/, ""));
        }
      });
      dataStream.pipe(logStream);
    }
    dataStream.once("end", () => {
      if (this._currentDataStream === dataStream) {
        this._currentDataStream = false;
      }
      this.logger.info({
        tnx: "message",
        inByteCount: dataStream.inByteCount,
        outByteCount: dataStream.outByteCount
      }, "<%s bytes encoded mime message (source size %s bytes)>", dataStream.outByteCount, dataStream.inByteCount);
    });
    return dataStream;
  }
  /** ACTIONS **/
  /**
   * Will be run after the connection is created and the server sends
   * a greeting. If the incoming message starts with 220 initiate
   * SMTP session by sending EHLO command
   *
   * @param str Message from the server
   * @internal
   */
  _actionGreeting(str) {
    this._clearPhase();
    if (str.substr(0, 3) !== "220") {
      this._onError(new Error("Invalid greeting. response=" + str), "EPROTOCOL", str, "CONN");
      return;
    }
    if (this.options.lmtp) {
      this._responseActions.push(this._actionLHLO);
      this._sendCommand("LHLO " + this.name);
    } else {
      this._responseActions.push(this._actionEHLO);
      this._sendCommand("EHLO " + this.name);
    }
  }
  /**
   * Handles server response for LHLO command. If it yielded in
   * error, emit 'error', otherwise treat this as an EHLO response
   *
   * @param str Message from the server
   * @internal
   */
  _actionLHLO(str) {
    if (str.charAt(0) !== "2") {
      this._onError(new Error("Invalid LHLO. response=" + str), "EPROTOCOL", str, "LHLO");
      return;
    }
    this._actionEHLO(str);
  }
  /**
   * Handles server response for EHLO command. If it yielded in
   * error, try HELO instead, otherwise initiate TLS negotiation
   * if STARTTLS is supported by the server or move into the
   * authentication phase.
   *
   * @param str Message from the server
   * @internal
   */
  _actionEHLO(str) {
    if (str.substr(0, 3) === "421") {
      this._onError(new Error("Server terminates connection. response=" + str), "ECONNECTION", str, "EHLO");
      return;
    }
    if (str.charAt(0) !== "2") {
      if (this.options.requireTLS) {
        this._onError(new Error("EHLO failed but HELO does not support required STARTTLS. response=" + str), "ECONNECTION", str, "EHLO");
        return;
      }
      this._responseActions.push(this._actionHELO);
      this._sendCommand("HELO " + this.name);
      return;
    }
    if (!this.secure && !this.options.ignoreTLS && (/[ -]STARTTLS\b/im.test(str) || this.options.requireTLS)) {
      this._plaintextEhlo = str;
      this._sendCommand("STARTTLS");
      this._responseActions.push(this._actionSTARTTLS);
      return;
    }
    this._parseEhloExtensions(str);
    this.emit("connect");
  }
  /**
   * Reads the extensions and the authentication mechanisms out of an EHLO response
   *
   * @param str EHLO response from the server
   * @internal
   */
  _parseEhloExtensions(str) {
    let match;
    this._ehloLines = str.split(/\r?\n/).map((line) => line.replace(/^\d+[ -]/, "").trim()).filter((line) => line).slice(1);
    if (/[ -]SMTPUTF8\b/im.test(str)) {
      this._supportedExtensions.push("SMTPUTF8");
    }
    if (/[ -]DSN\b/im.test(str)) {
      this._supportedExtensions.push("DSN");
    }
    if (/[ -]8BITMIME\b/im.test(str)) {
      this._supportedExtensions.push("8BITMIME");
    }
    if (/[ -]REQUIRETLS\b/im.test(str)) {
      this._supportedExtensions.push("REQUIRETLS");
    }
    if (/[ -]PIPELINING\b/im.test(str)) {
      this._supportedExtensions.push("PIPELINING");
    }
    if (/[ -]AUTH\b/i.test(str)) {
      this.allowsAuth = true;
    }
    const authMechanisms = /* @__PURE__ */ new Set();
    for (const line of this._ehloLines) {
      const authMatch = /^AUTH[\s=](.*)/i.exec(line);
      if (authMatch) {
        for (const mechanism of authMatch[1].split(/[\s=]+/)) {
          authMechanisms.add(mechanism.toUpperCase());
        }
      }
    }
    for (const mechanism of ["PLAIN", "LOGIN", "CRAM-MD5", "XOAUTH2"]) {
      if (authMechanisms.has(mechanism)) {
        this._supportedAuth.push(mechanism);
      }
    }
    if (match = str.match(/[ -]SIZE(?:[ \t]+(\d+))?/im)) {
      this._supportedExtensions.push("SIZE");
      this._maxAllowedSize = Number(match[1]) || 0;
    }
  }
  /**
   * Handles server response for HELO command. If it yielded in
   * error, emit 'error', otherwise move into the authentication phase.
   *
   * @param str Message from the server
   * @internal
   */
  _actionHELO(str) {
    if (str.charAt(0) !== "2") {
      this._onError(new Error("Invalid HELO. response=" + str), "EPROTOCOL", str, "HELO");
      return;
    }
    this.allowsAuth = true;
    this.emit("connect");
  }
  /**
   * Handles server response for STARTTLS command. If there's an error
   * try HELO instead, otherwise initiate TLS upgrade. If the upgrade
   * succeedes restart the EHLO
   *
   * @param str Message from the server
   * @internal
   */
  _actionSTARTTLS(str) {
    if (str.charAt(0) !== "2") {
      if (this.options.opportunisticTLS) {
        this.logger.info({
          tnx: "smtp"
        }, "Failed STARTTLS upgrade, continuing unencrypted");
        if (this._plaintextEhlo) {
          this._parseEhloExtensions(this._plaintextEhlo);
          this._plaintextEhlo = false;
          this.allowsAuth = false;
          this._supportedAuth = [];
        }
        this.emit("connect");
        return;
      }
      this._onError(new Error("Error upgrading connection with STARTTLS"), "ETLS", str, "STARTTLS");
      return;
    }
    this._upgradeConnection((err, secured) => {
      if (err) {
        this._onError(new Error("Error initiating TLS - " + (err.message || err)), "ETLS", false, "STARTTLS");
        return;
      }
      this.logger.info({
        tnx: "smtp"
      }, "Connection upgraded with STARTTLS");
      if (secured) {
        if (this.options.lmtp) {
          this._responseActions.push(this._actionLHLO);
          this._sendCommand("LHLO " + this.name);
        } else {
          this._responseActions.push(this._actionEHLO);
          this._sendCommand("EHLO " + this.name);
        }
      } else {
        this.emit("connect");
      }
    });
  }
  /**
   * Handle the response for AUTH LOGIN command. We are expecting
   * '334 VXNlcm5hbWU6' (base64 for 'Username:'). Data to be sent as
   * response needs to be base64 encoded username. We do not need
   * exact match but settle with 334 response in general as some
   * hosts invalidly use a longer message than VXNlcm5hbWU6
   *
   * @param str Message from the server
   * @param callback Callback to run once the authentication sequence completes
   * @internal
   */
  _actionAUTH_LOGIN_USER(str, callback) {
    if (!/^334[ -]/.test(str)) {
      callback(this._formatError('Invalid login sequence while waiting for "334 VXNlcm5hbWU6"', "EAUTH", str, "AUTH LOGIN"));
      return;
    }
    this._responseActions.push((str2) => {
      this._actionAUTH_LOGIN_PASS(str2, callback);
    });
    this._sendCommand(Buffer.from(this._auth.credentials.user + "", "utf-8").toString("base64"));
  }
  /**
   * Handle the response for AUTH CRAM-MD5 command. We are expecting
   * '334 <challenge string>'. Data to be sent as response needs to be
   * base64 decoded challenge string, MD5 hashed using the password as
   * a HMAC key, prefixed by the username and a space, and finally all
   * base64 encoded again.
   *
   * @param str Message from the server
   * @param callback Callback to run once the authentication sequence completes
   * @internal
   */
  _actionAUTH_CRAM_MD5(str, callback) {
    const challengeMatch = str.match(/^334\s+(.+)$/);
    if (!challengeMatch) {
      return callback(this._formatError("Invalid login sequence while waiting for server challenge string", "EAUTH", str, "AUTH CRAM-MD5"));
    }
    const base64decoded = Buffer.from(challengeMatch[1], "base64").toString("ascii");
    const hmacMD5 = crypto7.createHmac("md5", this._auth.credentials.pass);
    hmacMD5.update(base64decoded);
    const prepended = this._auth.credentials.user + " " + hmacMD5.digest("hex");
    this._responseActions.push((str2) => {
      this._actionAUTH_CRAM_MD5_PASS(str2, callback);
    });
    this._sendCommand(
      Buffer.from(prepended).toString("base64"),
      // hidden hash for logs
      Buffer.from(this._auth.credentials.user + " /* secret */").toString("base64")
    );
  }
  /**
   * Handles the response to CRAM-MD5 authentication, if there's no error,
   * the user can be considered logged in. Start waiting for a message to send
   *
   * @param str Message from the server
   * @param callback Callback to run once the authentication sequence completes
   * @internal
   */
  _actionAUTH_CRAM_MD5_PASS(str, callback) {
    if (!str.match(/^235\s+/)) {
      return callback(this._formatError('Invalid login sequence while waiting for "235"', "EAUTH", str, "AUTH CRAM-MD5"));
    }
    this.logger.info({
      tnx: "smtp",
      username: this._auth.user,
      action: "authenticated",
      method: this._authMethod
    }, "User %s authenticated", JSON.stringify(this._auth.user));
    this.authenticated = true;
    callback(null, true);
  }
  /**
   * Handle the response for AUTH LOGIN command. We are expecting
   * '334 UGFzc3dvcmQ6' (base64 for 'Password:'). Data to be sent as
   * response needs to be base64 encoded password.
   *
   * @param str Message from the server
   * @param callback Callback to run once the authentication sequence completes
   * @internal
   */
  _actionAUTH_LOGIN_PASS(str, callback) {
    if (!/^334[ -]/.test(str)) {
      return callback(this._formatError('Invalid login sequence while waiting for "334 UGFzc3dvcmQ6"', "EAUTH", str, "AUTH LOGIN"));
    }
    this._responseActions.push((str2) => {
      this._actionAUTHComplete(str2, callback);
    });
    this._sendCommand(
      Buffer.from((this._auth.credentials.pass || "").toString(), "utf-8").toString("base64"),
      // Hidden pass for logs
      Buffer.from("/* secret */", "utf-8").toString("base64")
    );
  }
  /**
   * Handles the response for authentication, if there's no error,
   * the user can be considered logged in. Start waiting for a message to send
   *
   * @param str Message from the server
   * @param isRetry True if this is a retry after a failed login, or the callback itself
   * @param [callback] Callback to run once the authentication sequence completes
   * @internal
   */
  _actionAUTHComplete(str, isRetry, callback) {
    if (!callback && typeof isRetry === "function") {
      callback = isRetry;
      isRetry = false;
    }
    if (str.substr(0, 3) === "334") {
      this._responseActions.push((str2) => {
        if (isRetry || this._authMethod !== "XOAUTH2") {
          this._actionAUTHComplete(str2, true, callback);
        } else {
          setImmediate(() => this._handleXOauth2Token(true, callback));
        }
      });
      this._sendCommand("");
      return;
    }
    if (str.charAt(0) !== "2") {
      this.logger.info({
        tnx: "smtp",
        username: this._auth.user,
        action: "authfail",
        method: this._authMethod
      }, "User %s failed to authenticate", JSON.stringify(this._auth.user));
      return callback(this._formatError("Invalid login", "EAUTH", str, "AUTH " + this._authMethod));
    }
    this.logger.info({
      tnx: "smtp",
      username: this._auth.user,
      action: "authenticated",
      method: this._authMethod
    }, "User %s authenticated", JSON.stringify(this._auth.user));
    this.authenticated = true;
    callback(null, true);
  }
  /**
   * Handle response for a MAIL FROM: command
   *
   * @param str Message from the server
   * @param callback Callback to run once the envelope is processed
   * @internal
   */
  _actionMAIL(str, callback) {
    const envelope = this._envelope;
    if (Number(str.charAt(0)) !== 2) {
      const message = this._usingSmtpUtf8 && /^550 /.test(str) && /[\x80-\uFFFF]/.test(envelope.from) ? "Internationalized mailbox name not allowed" : "Mail command failed";
      envelope.mailError = this._formatError(message, "EENVELOPE", str, "MAIL FROM");
    }
    this._advanceEnvelope(str, callback);
  }
  /**
   * Handle response for a RCPT TO: command
   *
   * @param str Message from the server
   * @param callback Callback to run once the envelope is processed
   * @internal
   */
  _actionRCPT(str, callback) {
    const envelope = this._envelope;
    let err;
    const curRecipient = this._recipientQueue.shift();
    if (Number(str.charAt(0)) !== 2) {
      const message = this._usingSmtpUtf8 && /^553 /.test(str) && /[\x80-\uFFFF]/.test(curRecipient) ? "Internationalized mailbox name not allowed" : "Recipient command failed";
      envelope.rejected.push(curRecipient);
      err = this._formatError(message, "EENVELOPE", str, "RCPT TO");
      err.recipient = curRecipient;
      envelope.rejectedErrors.push(err);
    } else {
      envelope.accepted.push(curRecipient);
    }
    this._advanceEnvelope(str, callback);
  }
  /**
   * Moves the envelope on after a reply to MAIL FROM or RCPT TO. A pipelined envelope sent every
   * command at once and is decided by the reply to DATA. Otherwise the commands go one at a
   * time: the next recipient, or once every reply is in, DATA or the error that ends the message
   *
   * @param str The reply that was handled
   * @param callback Callback to run once the envelope is processed
   * @internal
   */
  _advanceEnvelope(str, callback) {
    const envelope = this._envelope;
    if (envelope.pipelined) {
      return;
    }
    if (envelope.mailError) {
      return callback(envelope.mailError);
    }
    if (envelope.rcptQueue.length) {
      return this._sendRcpt(envelope.rcptQueue.shift(), callback);
    }
    if (this._recipientQueue.length) {
      return;
    }
    const err = this._envelopeError(str);
    if (err) {
      return callback(err);
    }
    this._responseActions.push((str2) => {
      this._actionDATA(str2, callback);
    });
    this._sendCommand("DATA");
  }
  /**
   * Decides how the envelope went once every reply to MAIL FROM and RCPT TO is in. Called after
   * the last RCPT TO reply, or with PIPELINING on the reply to the DATA command sent along
   *
   * @param str The reply being handled
   * @returns The error to fail the message with, or null when DATA can go ahead
   * @internal
   */
  _envelopeError(str) {
    const envelope = this._envelope;
    if (envelope.mailError) {
      return envelope.mailError;
    }
    if (envelope.accepted.length) {
      return null;
    }
    const deferred = envelope.rejectedErrors.find((rejectedErr) => rejectedErr.responseCode && rejectedErr.responseCode < 500);
    const lastRejected = envelope.rejectedErrors[envelope.rejectedErrors.length - 1];
    const reply = deferred?.response ?? (envelope.pipelined && lastRejected ? lastRejected.response : str);
    const err = this._formatError("Can't send mail - all recipients were rejected", "EENVELOPE", reply, "RCPT TO");
    err.rejected = envelope.rejected;
    err.rejectedErrors = envelope.rejectedErrors;
    return err;
  }
  /**
   * Handle response for a DATA command
   *
   * @param str Message from the server
   * @param callback Callback to run once the envelope is processed
   * @internal
   */
  _actionDATA(str, callback) {
    const envelope = this._envelope;
    if (envelope.pipelined) {
      const err = this._envelopeError(str);
      if (err) {
        if (/^3/.test(str)) {
          if (envelope.mailError) {
            this.close();
            return callback(err);
          }
          this._responseActions.push(() => callback(err));
          this._sendCommand(".");
          return;
        }
        return callback(err);
      }
    }
    if (!/^[23]/.test(str)) {
      return callback(this._formatError("Data command failed", "EENVELOPE", str, "DATA"));
    }
    const response = {
      accepted: envelope.accepted,
      rejected: envelope.rejected
    };
    if (this._ehloLines && this._ehloLines.length) {
      response.ehlo = this._ehloLines;
    }
    if (envelope.rejectedErrors.length) {
      response.rejectedErrors = envelope.rejectedErrors;
    }
    callback(null, response);
  }
  /**
   * Handle response for a DATA stream when using SMTP
   * We expect a single response that defines if the sending succeeded or failed
   *
   * @param str Message from the server
   * @param callback Callback to run with the final send result
   * @internal
   */
  _actionSMTPStream(str, callback) {
    if (Number(str.charAt(0)) !== 2) {
      return callback(this._formatError("Message failed", "EMESSAGE", str, "DATA"));
    }
    return callback(null, str);
  }
  /**
   * Handle response for a DATA stream
   * We expect a separate response for every recipient. All recipients can either
   * succeed or fail separately
   *
   * @param recipient The recipient this response applies to
   * @param final Is this the final recipient?
   * @param str Message from the server
   * @param callback Callback to run with the final send result
   * @internal
   */
  _actionLMTPStream(recipient, final, str, callback) {
    const envelope = this._envelope;
    let err;
    if (Number(str.charAt(0)) !== 2) {
      err = this._formatError("Message failed for recipient " + recipient, "EMESSAGE", str, "DATA");
      err.recipient = recipient;
      envelope.rejected.push(recipient);
      envelope.rejectedErrors.push(err);
      for (let i = 0, len = envelope.accepted.length; i < len; i++) {
        if (envelope.accepted[i] === recipient) {
          envelope.accepted.splice(i, 1);
        }
      }
    }
    if (final) {
      return callback(null, str);
    }
  }
  /** @internal */
  _handleXOauth2Token(isRetry, callback) {
    this._auth.oauth2.getToken(isRetry, (err, accessToken) => {
      if (err) {
        this.logger.info({
          tnx: "smtp",
          username: this._auth.user,
          action: "authfail",
          method: this._authMethod
        }, "User %s failed to authenticate", JSON.stringify(this._auth.user));
        return callback(this._formatError(err, "EAUTH", false, "AUTH XOAUTH2"));
      }
      this._responseActions.push((str) => {
        this._actionAUTHComplete(str, isRetry, callback);
      });
      this._sendCommand(
        "AUTH XOAUTH2 " + this._auth.oauth2.buildXOAuth2Token(accessToken),
        //  Hidden for logs
        "AUTH XOAUTH2 " + this._auth.oauth2.buildXOAuth2Token("/* secret */")
      );
    });
  }
  /**
   *
   * @param command
   * @internal
   */
  _isDestroyedMessage(command) {
    if (this._destroyed) {
      return "Cannot " + command + " - smtp connection is already destroyed.";
    }
    if (this._socket) {
      if (this._socket.destroyed) {
        return "Cannot " + command + " - smtp connection socket is already destroyed.";
      }
      if (!this._socket.writable) {
        return "Cannot " + command + " - smtp connection socket is already half-closed.";
      }
    }
  }
  /** @internal */
  _getHostname() {
    let defaultHostname;
    try {
      defaultHostname = os2.hostname() || "";
    } catch (_err) {
      defaultHostname = "localhost";
    }
    if (!defaultHostname || defaultHostname.indexOf(".") < 0) {
      defaultHostname = "[127.0.0.1]";
    }
    if (defaultHostname.match(/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/)) {
      defaultHostname = "[" + defaultHostname + "]";
    }
    return defaultHostname;
  }
};
var smtp_connection_default = SMTPConnection;

// node_modules/nodemailer/dist/esm/xoauth2/index.js
import { Stream } from "node:stream";
import crypto8 from "node:crypto";
var XOAuth2 = class extends Stream {
  constructor(options, logger) {
    super();
    this.options = options || {};
    this.configError = false;
    if (options && options.serviceClient) {
      if (!options.privateKey || !options.user) {
        const err = new Error('Options "privateKey" and "user" are required for service account!');
        err.code = EOAUTH2;
        this.configError = err;
      }
      const serviceRequestTimeout = Math.min(Math.max(Number(this.options.serviceRequestTimeout) || 0, 0), 3600);
      this.options.serviceRequestTimeout = serviceRequestTimeout || 5 * 60;
    }
    this.logger = getLogger({
      logger
    }, {
      component: this.options.component || "OAuth2"
    });
    this.provisionCallback = typeof this.options.provisionCallback === "function" ? this.options.provisionCallback : false;
    this.options.accessUrl = this.options.accessUrl || "https://accounts.google.com/o/oauth2/token";
    this.options.customHeaders = this.options.customHeaders || {};
    this.options.customParams = this.options.customParams || {};
    this.accessToken = this.options.accessToken || false;
    if (this.options.expires && Number(this.options.expires)) {
      this.expires = this.options.expires;
    } else {
      const timeout = Math.max(Number(this.options.timeout) || 0, 0);
      this.expires = timeout && Date.now() + timeout * 1e3 || 0;
    }
    this.renewing = false;
    this.renewalQueue = [];
  }
  /**
   * Returns or generates (if previous has expired) a XOAuth2 token
   *
   * @param renew If false then use cached access token (if available)
   * @param callback Callback function with error object and token string
   */
  getToken(renew, callback) {
    const done = callback;
    if (this.configError) {
      return done(this.configError);
    }
    if (!renew && this.accessToken && (!this.expires || this.expires > Date.now())) {
      this.logger.debug({
        tnx: "OAUTH2",
        user: this.options.user,
        action: "reuse"
      }, "Reusing existing access token for %s", this.options.user);
      return callback(null, this.accessToken);
    }
    if (!this.provisionCallback && !this.options.refreshToken && !this.options.serviceClient) {
      if (this.accessToken) {
        this.logger.debug({
          tnx: "OAUTH2",
          user: this.options.user,
          action: "reuse"
        }, "Reusing existing access token (no refresh capability) for %s", this.options.user);
        return callback(null, this.accessToken);
      }
      this.logger.error({
        tnx: "OAUTH2",
        user: this.options.user,
        action: "renew"
      }, "Cannot renew access token for %s: No refresh mechanism available", this.options.user);
      const err = new Error("Can't create new access token for user");
      err.code = EOAUTH2;
      return done(err);
    }
    if (this.renewing) {
      this.renewalQueue.push({ renew, callback: done });
      return;
    }
    this.renewing = true;
    const generateCallback = (err, accessToken) => {
      this.renewalQueue.forEach((item) => item.callback(err, accessToken));
      this.renewalQueue = [];
      this.renewing = false;
      if (err) {
        this.logger.error({
          err,
          tnx: "OAUTH2",
          user: this.options.user,
          action: "renew"
        }, "Failed generating new Access Token for %s", this.options.user);
      } else {
        this.logger.info({
          tnx: "OAUTH2",
          user: this.options.user,
          action: "renew"
        }, "Generated new Access Token for %s", this.options.user);
      }
      done(err, accessToken);
    };
    if (this.provisionCallback) {
      this.provisionCallback(this.options.user, !!renew, (err, accessToken, expires) => {
        if (!err && accessToken) {
          this.accessToken = accessToken;
          this.expires = expires || 0;
        }
        generateCallback(err, accessToken);
      });
    } else {
      this.generateToken(generateCallback);
    }
  }
  /**
   * Updates token values
   *
   * @param accessToken New access token
   * @param timeout Access token lifetime in seconds
   *
   * Emits 'token': { user: User email-address, accessToken: the new accessToken, timeout: TTL in seconds}
   */
  updateToken(accessToken, timeout) {
    this.accessToken = accessToken;
    timeout = Math.max(Number(timeout) || 0, 0);
    this.expires = timeout && Date.now() + timeout * 1e3 || 0;
    this.emit("token", {
      user: this.options.user,
      accessToken: accessToken || "",
      expires: this.expires
    });
  }
  /**
   * Generates a new XOAuth2 token with the credentials provided at initialization
   *
   * @param callback Callback function with error object and token string
   */
  generateToken(callback) {
    const done = callback;
    let urlOptions;
    let loggedUrlOptions;
    if (this.options.serviceClient) {
      const iat = Math.floor(Date.now() / 1e3);
      const tokenData = {
        iss: this.options.serviceClient,
        scope: this.options.scope || "https://mail.google.com/",
        sub: this.options.user,
        aud: this.options.accessUrl,
        iat,
        exp: iat + this.options.serviceRequestTimeout
      };
      let token;
      try {
        token = this.jwtSignRS256(tokenData);
      } catch (_err) {
        const err = new Error("Can't generate token. Check your auth options");
        err.code = EOAUTH2;
        return done(err);
      }
      urlOptions = {
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: token
      };
      loggedUrlOptions = {
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: tokenData
      };
    } else {
      if (!this.options.refreshToken) {
        const err = new Error("Can't create new access token for user");
        err.code = EOAUTH2;
        return done(err);
      }
      urlOptions = {
        client_id: this.options.clientId || "",
        client_secret: this.options.clientSecret || "",
        refresh_token: this.options.refreshToken,
        grant_type: "refresh_token"
      };
      loggedUrlOptions = {
        client_id: this.options.clientId || "",
        client_secret: (this.options.clientSecret || "").substr(0, 6) + "...",
        refresh_token: (this.options.refreshToken || "").substr(0, 6) + "...",
        grant_type: "refresh_token"
      };
    }
    const customParams = this.options.customParams || {};
    Object.assign(urlOptions, customParams);
    for (const key of Object.keys(customParams)) {
      const param = customParams[key];
      loggedUrlOptions[key] = (param === void 0 || param === null ? "" : String(param)).substr(0, 6) + "...";
    }
    this.logger.debug({
      tnx: "OAUTH2",
      user: this.options.user,
      action: "generate"
    }, "Requesting token using: %s", JSON.stringify(loggedUrlOptions));
    this.postRequest(this.options.accessUrl, urlOptions, this.options, (error3, body) => {
      let data;
      if (error3) {
        return done(error3);
      }
      try {
        data = JSON.parse(body.toString());
      } catch (E) {
        return done(E);
      }
      if (!data || typeof data !== "object") {
        this.logger.debug({
          tnx: "OAUTH2",
          user: this.options.user,
          action: "post"
        }, "Response: %s", (body || "").toString());
        const err2 = new Error("Invalid authentication response");
        err2.code = EOAUTH2;
        return done(err2);
      }
      const logData = Object.assign({}, data);
      if (logData.access_token) {
        logData.access_token = (logData.access_token || "").toString().substr(0, 6) + "...";
      }
      this.logger.debug({
        tnx: "OAUTH2",
        user: this.options.user,
        action: "post"
      }, "Response: %s", JSON.stringify(logData));
      if (data.error) {
        let errorMessage = data.error;
        if (data.error_description) {
          errorMessage += ": " + data.error_description;
        }
        if (data.error_uri) {
          errorMessage += " (" + data.error_uri + ")";
        }
        const err2 = new Error(errorMessage);
        err2.code = EOAUTH2;
        return done(err2);
      }
      if (data.access_token) {
        this.updateToken(data.access_token, data.expires_in);
        return callback(null, this.accessToken);
      }
      const err = new Error("No access token");
      err.code = EOAUTH2;
      return done(err);
    });
  }
  /**
   * Converts an access_token and user id into a base64 encoded XOAuth2 token
   *
   * @param [accessToken] Access token string
   * @return Base64 encoded token for IMAP or SMTP login
   */
  buildXOAuth2Token(accessToken) {
    const authData = ["user=" + (this.options.user || ""), "auth=Bearer " + (accessToken || this.accessToken), "", ""];
    return Buffer.from(authData.join(""), "utf-8").toString("base64");
  }
  /**
   * Custom POST request handler.
   * This is only needed to keep paths short in Windows, usually this module
   * is a dependency of a dependency and if it tries to require something
   * like the request module the paths get way too long to handle for Windows.
   * As we do only a simple POST request we do not actually require complicated
   * logic support (no redirects, no nothing) anyway.
   *
   * @param url Url to POST to
   * @param payload Payload to POST
   * @param params Client options, the customHeaders and tls values are used for the request
   * @param callback Callback function with (err, buff)
   */
  postRequest(url, payload, params, callback) {
    let returned = false;
    const chunks = [];
    let chunklen = 0;
    const fetchOptions = {
      method: "post",
      headers: params.customHeaders,
      body: payload,
      allowErrorResponse: true,
      // unset falls back to the fetch default, a stalled token endpoint would otherwise keep
      // `renewing` set and queue every later request
      timeout: params.requestTimeout
    };
    if (/^https:/i.test(url)) {
      fetchOptions.tls = Object.assign({ rejectUnauthorized: true }, params.tls || {});
    }
    const req = fetch_default(url, fetchOptions);
    req.on("readable", () => {
      let chunk;
      while ((chunk = req.read()) !== null) {
        chunks.push(chunk);
        chunklen += chunk.length;
      }
    });
    req.once("error", (err) => {
      if (returned) {
        return;
      }
      returned = true;
      return callback(err);
    });
    req.once("end", () => {
      if (returned) {
        return;
      }
      returned = true;
      return callback(null, Buffer.concat(chunks, chunklen));
    });
  }
  /**
   * Encodes a buffer or a string into Base64url format
   *
   * @param data The data to convert
   * @return The encoded string
   */
  toBase64URL(data) {
    if (typeof data === "string") {
      data = Buffer.from(data);
    }
    return data.toString("base64").replace(/[=]+/g, "").replace(/\+/g, "-").replace(/\//g, "_");
  }
  /**
   * Creates a JSON Web Token signed with RS256 (SHA256 + RSA)
   *
   * @param payload The payload to include in the generated token
   * @return The generated and signed token
   */
  jwtSignRS256(payload) {
    const signedPayload = ['{"alg":"RS256","typ":"JWT"}', JSON.stringify(payload)].map((val) => this.toBase64URL(val)).join(".");
    const signature = crypto8.createSign("RSA-SHA256").update(signedPayload).sign(this.options.privateKey);
    return signedPayload + "." + this.toBase64URL(signature);
  }
};
var xoauth2_default = XOAuth2;

// node_modules/nodemailer/dist/esm/smtp-pool/pool-resource.js
import { EventEmitter as EventEmitter3 } from "node:events";
var PoolResource = class extends EventEmitter3 {
  constructor(pool2) {
    super();
    this.pool = pool2;
    this.options = pool2.options;
    this.logger = this.pool.logger;
    if (this.options.auth) {
      switch ((this.options.auth.type || "").toString().toUpperCase()) {
        case "OAUTH2": {
          const oauth2 = new xoauth2_default(this.options.auth, this.logger);
          oauth2.provisionCallback = this.pool.mailer && this.pool.mailer.get("oauth2_provision_cb") || oauth2.provisionCallback;
          this.auth = {
            type: "OAUTH2",
            user: this.options.auth.user,
            oauth2,
            method: "XOAUTH2"
          };
          oauth2.on("token", (token) => this.pool.mailer.emit("token", token));
          oauth2.on("error", (err) => this._fail(err));
          break;
        }
        default:
          if (!this.options.auth.user && !this.options.auth.pass) {
            break;
          }
          this.auth = {
            type: (this.options.auth.type || "").toString().toUpperCase() || "LOGIN",
            user: this.options.auth.user,
            credentials: {
              user: this.options.auth.user || "",
              pass: this.options.auth.pass,
              options: this.options.auth.options
            },
            method: (this.options.auth.method || "").trim().toUpperCase() || this.options.authMethod || false
          };
      }
    }
    this._connection = false;
    this._connected = false;
    this.messages = 0;
    this.available = true;
    this._failed = false;
    this._sending = false;
    this._idleTimer = false;
  }
  /**
   * Emits 'error' for the first failure only. A dead resource can report the same failure more
   * than once (the connection error, then the send callback), the pool handles it once
   * @internal
   */
  _fail(err) {
    if (this._failed) {
      return;
    }
    this._failed = true;
    this.emit("error", err);
  }
  /**
   * Initiates a connection to the SMTP server
   *
   * @param callback Callback function to run once the connection is established or failed
   */
  connect(callback) {
    const connectStartedAt = Date.now();
    this.pool.getSocket(Object.assign({}, this.options, { connectStartedAt }), (err, socketOptions) => {
      if (err) {
        this._fail(err);
        return callback(err);
      }
      let returned = false;
      let options = this.options;
      if (socketOptions && socketOptions.connection) {
        this.logger.info({
          tnx: "proxy",
          remoteAddress: socketOptions.connection.remoteAddress,
          remotePort: socketOptions.connection.remotePort,
          destHost: options.host || "",
          destPort: options.port || "",
          action: "connected"
        }, "Using proxied socket from %s:%s to %s:%s", socketOptions.connection.remoteAddress, socketOptions.connection.remotePort, options.host || "", options.port || "");
        options = Object.assign(assign(false, options), socketOptions);
      }
      this.connection = new smtp_connection_default(options);
      this.connection._connectStartedAt = connectStartedAt;
      this.connection.on("error", (err2) => {
        if (this._sending) {
          return;
        }
        if (this._connected && isTransientError(err2)) {
          this.logger.info({
            tnx: "pool",
            cid: this.id
          }, "Connection #%s was closed by the server: %s", this.id, err2.message);
          return;
        }
        this._fail(err2);
        if (returned) {
          return;
        }
        returned = true;
        return callback(err2);
      });
      this.connection.once("end", () => {
        this.close();
        returned = true;
      });
      this.connection.connect((err2) => {
        if (returned) {
          return;
        }
        if (err2) {
          returned = true;
          return;
        }
        if (this.auth && (this.connection.allowsAuth || options.forceAuth)) {
          this.connection.login(this.auth, (err3) => {
            if (returned) {
              return;
            }
            returned = true;
            if (err3) {
              this.connection.close();
              this._fail(err3);
              return callback(err3);
            }
            this._connected = true;
            callback(null, true);
          });
        } else {
          returned = true;
          this._connected = true;
          return callback(null, true);
        }
      });
    });
  }
  /**
   * Sends an e-mail to be sent using the selected settings
   *
   * @param mail Mail object
   * @param callback Callback function
   */
  send(mail, callback) {
    if (!this._connected) {
      return this.connect((err) => {
        if (err) {
          return callback(err);
        }
        return this.send(mail, callback);
      });
    }
    const envelope = mail.message.getEnvelope();
    const messageId = mail.message.messageId();
    const recipients = [].concat(envelope.to || []);
    if (recipients.length > 3) {
      recipients.push("...and " + recipients.splice(2).length + " more");
    }
    this.logger.info({
      tnx: "send",
      messageId,
      cid: this.id
    }, "Sending message %s using #%s to <%s>", messageId, this.id, recipients.join(", "));
    if (mail.data.dsn) {
      envelope.dsn = mail.data.dsn;
    }
    if (mail.data.requireTLSExtensionEnabled) {
      envelope.requireTLSExtensionEnabled = mail.data.requireTLSExtensionEnabled;
    }
    this._sending = true;
    const reused = this.messages > 0;
    const messageStream = mail.message.createReadStream();
    this.connection.send(envelope, messageStream, (err, info) => {
      this._sending = false;
      this.messages++;
      if (err) {
        if (reused && messageStream.readableDidRead === false && isTransientError(err)) {
          this.logger.info({
            tnx: "pool",
            cid: this.id,
            messageId
          }, "Connection #%s was closed by the server before message %s was sent: %s", this.id, messageId, err.message);
          this.connection.close();
          return;
        }
        if ((err.code === EENVELOPE || err.code === EMESSAGE) && err.responseCode !== 421 && !this.connection._destroyed) {
          this.connection.reset((resetErr) => {
            if (resetErr) {
              this.connection.close();
              return;
            }
            this._release();
          });
          return callback(err);
        }
        this.connection.close();
        this._fail(err);
        return callback(err);
      }
      info.envelope = {
        from: envelope.from,
        to: envelope.to
      };
      info.messageId = messageId;
      setImmediate(() => this._release());
      callback(null, info);
    });
  }
  /**
   * Makes the connection available for the next message, or closes it once it has sent
   * maxMessages messages
   *
   * @internal
   */
  _release() {
    if (this.messages >= this.options.maxMessages) {
      const err = new Error("Resource exhausted");
      err.code = EMAXLIMIT;
      this.connection.close();
      this._fail(err);
      return;
    }
    this.pool._checkRateLimit(() => {
      this.available = true;
      this._startIdleTimer();
      this.emit("available");
    });
  }
  /** @internal */
  _startIdleTimer() {
    if (!this.options.idleTimeout || this.options.idleTimeout < 0) {
      return;
    }
    if (this._idleTimer && typeof this._idleTimer.refresh === "function") {
      this._idleTimer.refresh();
      return;
    }
    clearTimeout(this._idleTimer);
    this._idleTimer = setTimeout(() => {
      if (!this.available) {
        return;
      }
      this.logger.debug({
        tnx: "pool",
        cid: this.id
      }, "Closing connection #%s after it was idle for %sms", this.id, this.options.idleTimeout);
      this.available = false;
      this.connection.quit();
    }, this.options.idleTimeout);
    if (typeof this._idleTimer.unref === "function") {
      this._idleTimer.unref();
    }
  }
  /** @internal */
  _stopIdleTimer() {
    clearTimeout(this._idleTimer);
    this._idleTimer = false;
  }
  /**
   * Closes the connection
   */
  close() {
    this._connected = false;
    this._stopIdleTimer();
    if (this.auth && this.auth.oauth2) {
      this.auth.oauth2.removeAllListeners();
    }
    if (this.connection) {
      this.connection.close();
    }
    this.emit("close");
  }
};

// node_modules/nodemailer/dist/esm/well-known/services.js
var services = {
  "126": {
    "description": "126 Mail (NetEase)",
    "host": "smtp.126.com",
    "port": 465,
    "secure": true
  },
  "163": {
    "description": "163 Mail (NetEase)",
    "host": "smtp.163.com",
    "port": 465,
    "secure": true
  },
  "1und1": {
    "description": "1&1 Mail (German hosting provider)",
    "host": "smtp.1und1.de",
    "port": 465,
    "secure": true,
    "authMethod": "LOGIN"
  },
  "Aliyun": {
    "description": "Alibaba Cloud Mail",
    "domains": [
      "aliyun.com"
    ],
    "host": "smtp.aliyun.com",
    "port": 465,
    "secure": true
  },
  "AliyunQiye": {
    "description": "Alibaba Cloud Enterprise Mail",
    "host": "smtp.qiye.aliyun.com",
    "port": 465,
    "secure": true
  },
  "AOL": {
    "description": "AOL Mail",
    "domains": [
      "aol.com"
    ],
    "host": "smtp.aol.com",
    "port": 587
  },
  "Aruba": {
    "description": "Aruba PEC (Italian email provider)",
    "domains": [
      "aruba.it",
      "pec.aruba.it"
    ],
    "aliases": [
      "Aruba PEC"
    ],
    "host": "smtps.aruba.it",
    "port": 465,
    "secure": true,
    "authMethod": "LOGIN"
  },
  "Bluewin": {
    "description": "Bluewin (Swiss email provider)",
    "host": "smtpauths.bluewin.ch",
    "domains": [
      "bluewin.ch"
    ],
    "port": 465
  },
  "BOL": {
    "description": "BOL Mail (Brazilian provider)",
    "domains": [
      "bol.com.br"
    ],
    "host": "smtp.bol.com.br",
    "port": 587,
    "requireTLS": true
  },
  "DebugMail": {
    "description": "DebugMail (email testing service)",
    "host": "debugmail.io",
    "port": 25
  },
  "Disroot": {
    "description": "Disroot (privacy-focused provider)",
    "domains": [
      "disroot.org"
    ],
    "host": "disroot.org",
    "port": 587,
    "secure": false,
    "authMethod": "LOGIN"
  },
  "DynectEmail": {
    "description": "Dyn Email Delivery",
    "aliases": [
      "Dynect"
    ],
    "host": "smtp.dynect.net",
    "port": 25
  },
  "ElasticEmail": {
    "description": "Elastic Email",
    "aliases": [
      "Elastic Email"
    ],
    "host": "smtp.elasticemail.com",
    "port": 465,
    "secure": true
  },
  "Ethereal": {
    "description": "Ethereal Email (email testing service)",
    "aliases": [
      "ethereal.email"
    ],
    "host": "smtp.ethereal.email",
    "port": 587
  },
  "FastMail": {
    "description": "FastMail",
    "domains": [
      "fastmail.com",
      "fastmail.fm"
    ],
    "host": "smtp.fastmail.com",
    "port": 465,
    "secure": true
  },
  "Feishu Mail": {
    "description": "Feishu Mail (Lark)",
    "aliases": [
      "Feishu",
      "FeishuMail"
    ],
    "domains": [
      "www.feishu.cn"
    ],
    "host": "smtp.feishu.cn",
    "port": 465,
    "secure": true
  },
  "Forward Email": {
    "description": "Forward Email (email forwarding service)",
    "aliases": [
      "FE",
      "ForwardEmail"
    ],
    "domains": [
      "forwardemail.net"
    ],
    "host": "smtp.forwardemail.net",
    "port": 465,
    "secure": true
  },
  "GandiMail": {
    "description": "Gandi Mail",
    "aliases": [
      "Gandi",
      "Gandi Mail"
    ],
    "host": "mail.gandi.net",
    "port": 587
  },
  "Gmail": {
    "description": "Gmail",
    "aliases": [
      "Google Mail"
    ],
    "domains": [
      "gmail.com",
      "googlemail.com"
    ],
    "host": "smtp.gmail.com",
    "port": 465,
    "secure": true
  },
  "GmailWorkspace": {
    "description": "Gmail Workspace",
    "aliases": [
      "Google Workspace Mail"
    ],
    "host": "smtp-relay.gmail.com",
    "port": 465,
    "secure": true
  },
  "GMX": {
    "description": "GMX Mail",
    "domains": [
      "gmx.com",
      "gmx.net",
      "gmx.de"
    ],
    "host": "mail.gmx.com",
    "port": 587
  },
  "Godaddy": {
    "description": "GoDaddy Email (US)",
    "host": "smtpout.secureserver.net",
    "port": 25
  },
  "GodaddyAsia": {
    "description": "GoDaddy Email (Asia)",
    "host": "smtp.asia.secureserver.net",
    "port": 25
  },
  "GodaddyEurope": {
    "description": "GoDaddy Email (Europe)",
    "host": "smtp.europe.secureserver.net",
    "port": 25
  },
  "hot.ee": {
    "description": "Hot.ee (Estonian email provider)",
    "host": "mail.hot.ee"
  },
  "Hotmail": {
    "description": "Outlook.com / Hotmail",
    "aliases": [
      "Outlook",
      "Outlook.com",
      "Hotmail.com"
    ],
    "domains": [
      "hotmail.com",
      "outlook.com"
    ],
    "host": "smtp-mail.outlook.com",
    "port": 587
  },
  "iCloud": {
    "description": "iCloud Mail",
    "aliases": [
      "Me",
      "Mac"
    ],
    "domains": [
      "icloud.com",
      "me.com",
      "mac.com"
    ],
    "host": "smtp.mail.me.com",
    "port": 587
  },
  "Infomaniak": {
    "description": "Infomaniak Mail (Swiss hosting provider)",
    "host": "mail.infomaniak.com",
    "domains": [
      "ik.me",
      "ikmail.com",
      "etik.com"
    ],
    "port": 587
  },
  "KolabNow": {
    "description": "KolabNow (secure email service)",
    "domains": [
      "kolabnow.com"
    ],
    "aliases": [
      "Kolab"
    ],
    "host": "smtp.kolabnow.com",
    "port": 465,
    "secure": true,
    "authMethod": "LOGIN"
  },
  "Loopia": {
    "description": "Loopia (Swedish hosting provider)",
    "host": "mailcluster.loopia.se",
    "port": 465
  },
  "Loops": {
    "description": "Loops",
    "host": "smtp.loops.so",
    "port": 587
  },
  "mail.ee": {
    "description": "Mail.ee (Estonian email provider)",
    "host": "smtp.mail.ee"
  },
  "Mail.ru": {
    "description": "Mail.ru",
    "host": "smtp.mail.ru",
    "port": 465,
    "secure": true
  },
  "Mailcatch.app": {
    "description": "Mailcatch (email testing service)",
    "host": "sandbox-smtp.mailcatch.app",
    "port": 2525
  },
  "Maildev": {
    "description": "MailDev (local email testing)",
    "port": 1025,
    "ignoreTLS": true
  },
  "MailerSend": {
    "description": "MailerSend",
    "host": "smtp.mailersend.net",
    "port": 587
  },
  "Mailgun": {
    "description": "Mailgun",
    "host": "smtp.mailgun.org",
    "port": 465,
    "secure": true
  },
  "Mailjet": {
    "description": "Mailjet",
    "host": "in.mailjet.com",
    "port": 587
  },
  "Mailosaur": {
    "description": "Mailosaur (email testing service)",
    "host": "mailosaur.io",
    "port": 25
  },
  "MailSenpai": {
    "description": "MailSenpai (SMTP Senpai, EU)",
    "host": "relay.mailsenpai.com",
    "port": 2525,
    "secure": false
  },
  "Mailtrap": {
    "description": "Mailtrap",
    "host": "live.smtp.mailtrap.io",
    "port": 587
  },
  "Mandrill": {
    "description": "Mandrill (by Mailchimp)",
    "host": "smtp.mandrillapp.com",
    "port": 587
  },
  "Naver": {
    "description": "Naver Mail (Korean email provider)",
    "host": "smtp.naver.com",
    "port": 587
  },
  "OhMySMTP": {
    "description": "OhMySMTP (email delivery service)",
    "host": "smtp.ohmysmtp.com",
    "port": 587,
    "secure": false
  },
  "One": {
    "description": "One.com Email",
    "host": "send.one.com",
    "port": 465,
    "secure": true
  },
  "OpenMailBox": {
    "description": "OpenMailBox",
    "aliases": [
      "OMB",
      "openmailbox.org"
    ],
    "host": "smtp.openmailbox.org",
    "port": 465,
    "secure": true
  },
  "Outlook365": {
    "description": "Microsoft 365 / Office 365",
    "host": "smtp.office365.com",
    "port": 587,
    "secure": false
  },
  "Oveyon": {
    "description": "Oveyon",
    "host": "smtp.oveyon.com",
    "port": 587,
    "secure": false,
    "requireTLS": true
  },
  "Postmark": {
    "description": "Postmark",
    "aliases": [
      "PostmarkApp"
    ],
    "host": "smtp.postmarkapp.com",
    "port": 2525
  },
  "Proton": {
    "description": "Proton Mail",
    "aliases": [
      "ProtonMail",
      "Proton.me",
      "Protonmail.com",
      "Protonmail.ch"
    ],
    "domains": [
      "proton.me",
      "protonmail.com",
      "pm.me",
      "protonmail.ch"
    ],
    "host": "smtp.protonmail.ch",
    "port": 587,
    "requireTLS": true
  },
  "qiye.aliyun": {
    "description": "Alibaba Mail Enterprise Edition",
    "host": "smtp.mxhichina.com",
    "port": "465",
    "secure": true
  },
  "QQ": {
    "description": "QQ Mail",
    "domains": [
      "qq.com"
    ],
    "host": "smtp.qq.com",
    "port": 465,
    "secure": true
  },
  "QQex": {
    "description": "QQ Enterprise Mail",
    "aliases": [
      "QQ Enterprise"
    ],
    "domains": [
      "exmail.qq.com"
    ],
    "host": "smtp.exmail.qq.com",
    "port": 465,
    "secure": true
  },
  "Resend": {
    "description": "Resend",
    "host": "smtp.resend.com",
    "port": 465,
    "secure": true
  },
  "Runbox": {
    "description": "Runbox (Norwegian email provider)",
    "domains": [
      "runbox.com"
    ],
    "host": "smtp.runbox.com",
    "port": 465,
    "secure": true
  },
  "SendCloud": {
    "description": "SendCloud (Chinese email delivery)",
    "host": "smtp.sendcloud.net",
    "port": 2525
  },
  "SendGrid": {
    "description": "SendGrid",
    "host": "smtp.sendgrid.net",
    "port": 587
  },
  "SendinBlue": {
    "description": "Brevo (formerly Sendinblue)",
    "aliases": [
      "Brevo"
    ],
    "host": "smtp-relay.brevo.com",
    "port": 587
  },
  "SendPulse": {
    "description": "SendPulse",
    "host": "smtp-pulse.com",
    "port": 465,
    "secure": true
  },
  "SES": {
    "description": "AWS SES US East (N. Virginia)",
    "host": "email-smtp.us-east-1.amazonaws.com",
    "port": 465,
    "secure": true
  },
  "SES-AP-NORTHEAST-1": {
    "description": "AWS SES Asia Pacific (Tokyo)",
    "host": "email-smtp.ap-northeast-1.amazonaws.com",
    "port": 465,
    "secure": true
  },
  "SES-AP-NORTHEAST-2": {
    "description": "AWS SES Asia Pacific (Seoul)",
    "host": "email-smtp.ap-northeast-2.amazonaws.com",
    "port": 465,
    "secure": true
  },
  "SES-AP-NORTHEAST-3": {
    "description": "AWS SES Asia Pacific (Osaka)",
    "host": "email-smtp.ap-northeast-3.amazonaws.com",
    "port": 465,
    "secure": true
  },
  "SES-AP-SOUTH-1": {
    "description": "AWS SES Asia Pacific (Mumbai)",
    "host": "email-smtp.ap-south-1.amazonaws.com",
    "port": 465,
    "secure": true
  },
  "SES-AP-SOUTHEAST-1": {
    "description": "AWS SES Asia Pacific (Singapore)",
    "host": "email-smtp.ap-southeast-1.amazonaws.com",
    "port": 465,
    "secure": true
  },
  "SES-AP-SOUTHEAST-2": {
    "description": "AWS SES Asia Pacific (Sydney)",
    "host": "email-smtp.ap-southeast-2.amazonaws.com",
    "port": 465,
    "secure": true
  },
  "SES-CA-CENTRAL-1": {
    "description": "AWS SES Canada (Central)",
    "host": "email-smtp.ca-central-1.amazonaws.com",
    "port": 465,
    "secure": true
  },
  "SES-EU-CENTRAL-1": {
    "description": "AWS SES Europe (Frankfurt)",
    "host": "email-smtp.eu-central-1.amazonaws.com",
    "port": 465,
    "secure": true
  },
  "SES-EU-NORTH-1": {
    "description": "AWS SES Europe (Stockholm)",
    "host": "email-smtp.eu-north-1.amazonaws.com",
    "port": 465,
    "secure": true
  },
  "SES-EU-WEST-1": {
    "description": "AWS SES Europe (Ireland)",
    "host": "email-smtp.eu-west-1.amazonaws.com",
    "port": 465,
    "secure": true
  },
  "SES-EU-WEST-2": {
    "description": "AWS SES Europe (London)",
    "host": "email-smtp.eu-west-2.amazonaws.com",
    "port": 465,
    "secure": true
  },
  "SES-EU-WEST-3": {
    "description": "AWS SES Europe (Paris)",
    "host": "email-smtp.eu-west-3.amazonaws.com",
    "port": 465,
    "secure": true
  },
  "SES-SA-EAST-1": {
    "description": "AWS SES South America (S\xE3o Paulo)",
    "host": "email-smtp.sa-east-1.amazonaws.com",
    "port": 465,
    "secure": true
  },
  "SES-US-EAST-1": {
    "description": "AWS SES US East (N. Virginia)",
    "host": "email-smtp.us-east-1.amazonaws.com",
    "port": 465,
    "secure": true
  },
  "SES-US-EAST-2": {
    "description": "AWS SES US East (Ohio)",
    "host": "email-smtp.us-east-2.amazonaws.com",
    "port": 465,
    "secure": true
  },
  "SES-US-GOV-EAST-1": {
    "description": "AWS SES GovCloud (US-East)",
    "host": "email-smtp.us-gov-east-1.amazonaws.com",
    "port": 465,
    "secure": true
  },
  "SES-US-GOV-WEST-1": {
    "description": "AWS SES GovCloud (US-West)",
    "host": "email-smtp.us-gov-west-1.amazonaws.com",
    "port": 465,
    "secure": true
  },
  "SES-US-WEST-1": {
    "description": "AWS SES US West (N. California)",
    "host": "email-smtp.us-west-1.amazonaws.com",
    "port": 465,
    "secure": true
  },
  "SES-US-WEST-2": {
    "description": "AWS SES US West (Oregon)",
    "host": "email-smtp.us-west-2.amazonaws.com",
    "port": 465,
    "secure": true
  },
  "Seznam": {
    "description": "Seznam Email (Czech email provider)",
    "aliases": [
      "Seznam Email"
    ],
    "domains": [
      "seznam.cz",
      "email.cz",
      "post.cz",
      "spoluzaci.cz"
    ],
    "host": "smtp.seznam.cz",
    "port": 465,
    "secure": true
  },
  "SMTP2GO": {
    "description": "SMTP2GO",
    "host": "mail.smtp2go.com",
    "port": 2525
  },
  "Sparkpost": {
    "description": "SparkPost",
    "aliases": [
      "SparkPost",
      "SparkPost Mail"
    ],
    "domains": [
      "sparkpost.com"
    ],
    "host": "smtp.sparkpostmail.com",
    "port": 587,
    "secure": false
  },
  "Tipimail": {
    "description": "Tipimail (email delivery service)",
    "host": "smtp.tipimail.com",
    "port": 587
  },
  "TurboSMTP": {
    "description": "TurboSMTP",
    "host": "pro.turbo-smtp.com",
    "port": 465,
    "secure": true
  },
  "TurboSMTP-EU": {
    "description": "TurboSMTP (EU region)",
    "host": "pro.eu.turbo-smtp.com",
    "port": 465,
    "secure": true
  },
  "Tutanota": {
    "description": "Tutanota (Tuta Mail)",
    "domains": [
      "tutanota.com",
      "tuta.com",
      "tutanota.de",
      "tuta.io"
    ],
    "host": "smtp.tutanota.com",
    "port": 465,
    "secure": true
  },
  "Yahoo": {
    "description": "Yahoo Mail",
    "domains": [
      "yahoo.com"
    ],
    "host": "smtp.mail.yahoo.com",
    "port": 465,
    "secure": true
  },
  "Yandex": {
    "description": "Yandex Mail",
    "domains": [
      "yandex.ru"
    ],
    "host": "smtp.yandex.ru",
    "port": 465,
    "secure": true
  },
  "Zimbra": {
    "description": "Zimbra Mail Server",
    "aliases": [
      "Zimbra Collaboration"
    ],
    "host": "smtp.zimbra.com",
    "port": 587,
    "requireTLS": true
  },
  "Zoho": {
    "description": "Zoho Mail",
    "host": "smtp.zoho.com",
    "port": 465,
    "secure": true,
    "authMethod": "LOGIN"
  }
};

// node_modules/nodemailer/dist/esm/well-known/index.js
var normalized = {};
Object.keys(services).forEach((key) => {
  const service = services[key];
  const normalizedService = normalizeService(service);
  normalized[normalizeKey(key)] = normalizedService;
  [].concat(service.aliases || []).forEach((alias) => {
    normalized[normalizeKey(alias)] = normalizedService;
  });
  [].concat(service.domains || []).forEach((domain) => {
    normalized[normalizeKey(domain)] = normalizedService;
  });
});
function normalizeKey(key) {
  return key.replace(/[^a-zA-Z0-9.-]/g, "").toLowerCase();
}
function normalizeService(service) {
  const response = {};
  Object.keys(service).forEach((key) => {
    if (!["domains", "aliases"].includes(key)) {
      response[key] = service[key];
    }
  });
  return response;
}
function wellKnown(key) {
  key = normalizeKey(key.split("@").pop());
  return normalized[key] || false;
}

// node_modules/nodemailer/dist/esm/smtp-pool/index.js
var REQUEUE_BASE_DELAY = 50;
var REQUEUE_MAX_DELAY = 2e3;
var SMTPPool = class extends EventEmitter4 {
  constructor(options) {
    super();
    options = options || {};
    if (typeof options === "string") {
      options = {
        url: options
      };
    }
    let urlData;
    let service = options.service;
    if (typeof options.getSocket === "function") {
      this.getSocket = options.getSocket;
    }
    if (options.url) {
      urlData = parseConnectionUrl(options.url);
      service = service || urlData.service;
    }
    this.options = assign(
      false,
      // create new object
      options,
      // regular options
      urlData,
      // url options
      service && wellKnown(service)
      // wellknown options
    );
    this.options.maxConnections = this.options.maxConnections || 5;
    this.options.maxMessages = this.options.maxMessages || 100;
    this.options.maxRequeues = typeof this.options.maxRequeues === "number" ? this.options.maxRequeues : 5;
    this.options.idleTimeout = typeof this.options.idleTimeout === "number" ? this.options.idleTimeout : 4 * 60 * 1e3;
    this.logger = getLogger(this.options, {
      component: this.options.component || "smtp-pool"
    });
    this.name = "SMTP (pool)";
    this.version = version + "[client:" + version + "]";
    this._rateLimit = {
      counter: 0,
      timeout: null,
      waiting: [],
      checkpoint: false,
      delta: Number(this.options.rateDelta) || 1e3,
      limit: Number(this.options.rateLimit) || 0
    };
    this._closed = false;
    this._queue = [];
    this._connections = [];
    this._connectionCounter = 0;
    this._pending = 0;
    this.idling = true;
    setImmediate(() => {
      if (this.idling) {
        this.emit("idle");
      }
    });
  }
  /**
   * Placeholder function for creating proxy sockets. This method immediatelly returns
   * without a socket
   *
   * @param options Connection options
   * @param callback Callback function to run with the socket keys
   */
  getSocket(options, callback) {
    setImmediate(() => callback(null, false));
  }
  /**
   * Queues an e-mail to be sent using the selected settings
   *
   * @param mail Mail object
   * @param callback Callback function
   */
  send(mail, callback) {
    if (this._closed) {
      const err = new Error("Connection pool was closed");
      err.code = ECONNECTION;
      setImmediate(() => callback(err));
      return false;
    }
    let counted = true;
    this._pending++;
    this._queue.push({
      mail,
      requeueAttempts: 0,
      callback: (err, info) => {
        if (counted) {
          counted = false;
          this._pending--;
        }
        callback(err, info);
      }
    });
    if (this.idling && this._queue.length >= this.options.maxConnections) {
      this.idling = false;
    }
    setImmediate(() => this._processMessages());
    return true;
  }
  /**
   * Closes all connections in the pool. If there is a message being sent, the connection
   * is closed later
   */
  close() {
    let connection;
    const len = this._connections.length;
    this._closed = true;
    this._clearRateLimit();
    if (!len && !this._queue.length) {
      return;
    }
    for (let i = len - 1; i >= 0; i--) {
      if (this._connections[i] && this._connections[i].available) {
        connection = this._connections[i];
        connection.close();
        this.logger.info({
          tnx: "connection",
          cid: connection.id,
          action: "removed"
        }, "Connection #%s removed", connection.id);
      }
    }
    if (len && !this._connections.length) {
      this.logger.debug({
        tnx: "connection"
      }, "All connections removed");
    }
    if (!this._queue.length) {
      return;
    }
    const invokeCallbacks = () => {
      if (!this._queue.length) {
        this.logger.debug({
          tnx: "connection"
        }, "Pending queue entries cleared");
        return;
      }
      const entry = this._queue.shift();
      if (entry && typeof entry.callback === "function") {
        try {
          entry.callback(new Error("Connection pool was closed"));
        } catch (E) {
          this.logger.error({
            err: E,
            tnx: "callback"
          }, "Callback error: %s", E.message);
        }
      }
      setImmediate(invokeCallbacks);
    };
    setImmediate(invokeCallbacks);
  }
  /**
   * Check the queue and available connections. If there is a message to be sent and there is
   * an available connection, then use this connection to send the mail
   * @internal
   */
  _processMessages() {
    if (this._closed) {
      return;
    }
    if (!this._queue.length) {
      if (!this.idling) {
        this.idling = true;
        this.emit("idle");
      }
      return;
    }
    let connection = this._connections.find((c) => c.available);
    if (!connection && this._connections.length < this.options.maxConnections) {
      connection = this._createConnection();
    }
    if (!connection) {
      this.idling = false;
      return;
    }
    if (!this.idling && this._queue.length < this.options.maxConnections) {
      this.idling = true;
      this.emit("idle");
    }
    const entry = connection.queueEntry = this._queue.shift();
    entry.messageId = (connection.queueEntry.mail.message.getHeader("message-id") || "").replace(/[<>\s]/g, "");
    connection.available = false;
    this.logger.debug({
      tnx: "pool",
      cid: connection.id,
      messageId: entry.messageId,
      action: "assign"
    }, "Assigned message <%s> to #%s (%s)", entry.messageId, connection.id, connection.messages + 1);
    if (this._rateLimit.limit) {
      this._rateLimit.counter++;
      if (!this._rateLimit.checkpoint) {
        this._rateLimit.checkpoint = Date.now();
      }
    }
    connection.send(entry.mail, (err, info) => {
      if (entry === connection.queueEntry) {
        try {
          entry.callback(err, info);
        } catch (E) {
          this.logger.error({
            err: E,
            tnx: "callback",
            cid: connection.id
          }, "Callback error for #%s: %s", connection.id, E.message);
        }
        connection.queueEntry = false;
      }
    });
  }
  /**
   * Creates a new pool resource
   * @internal
   */
  _createConnection() {
    const connection = new PoolResource(this);
    connection.id = ++this._connectionCounter;
    this.logger.info({
      tnx: "pool",
      cid: connection.id,
      action: "conection"
    }, "Created new pool resource #%s", connection.id);
    connection.on("available", () => {
      this.logger.debug({
        tnx: "connection",
        cid: connection.id,
        action: "available"
      }, "Connection #%s became available", connection.id);
      if (this._closed) {
        this.close();
      } else {
        this._processMessages();
      }
    });
    connection.once("error", (err) => {
      if (err.code !== EMAXLIMIT) {
        this.logger.warn({
          err,
          tnx: "pool",
          cid: connection.id
        }, "Pool Error for #%s: %s", connection.id, err.message);
      } else {
        this.logger.debug({
          tnx: "pool",
          cid: connection.id,
          action: "maxlimit"
        }, "Max messages limit exchausted for #%s", connection.id);
      }
      if (connection.queueEntry) {
        try {
          connection.queueEntry.callback(err);
        } catch (E) {
          this.logger.error({
            err: E,
            tnx: "callback",
            cid: connection.id
          }, "Callback error for #%s: %s", connection.id, E.message);
        }
        connection.queueEntry = false;
      }
      this._removeConnection(connection);
      this._continueProcessing();
    });
    connection.once("close", () => {
      this.logger.info({
        tnx: "connection",
        cid: connection.id,
        action: "closed"
      }, "Connection #%s was closed", connection.id);
      this._removeConnection(connection);
      if (connection.queueEntry) {
        setTimeout(() => {
          let delay = 0;
          if (connection.queueEntry) {
            if (this._shouldRequeuOnConnectionClose(connection.queueEntry)) {
              delay = this._requeueEntryOnConnectionClose(connection);
            } else {
              this._failDeliveryOnConnectionClose(connection);
            }
          }
          if (delay) {
            setTimeout(() => this._continueProcessing(), delay);
          } else {
            this._continueProcessing();
          }
        }, 50);
      } else {
        if (!this._closed && this.idling && !this._connections.length) {
          this.emit("clear");
        }
        this._continueProcessing();
      }
    });
    this._connections.push(connection);
    return connection;
  }
  /** @internal */
  _shouldRequeuOnConnectionClose(queueEntry) {
    if (this.options.maxRequeues < 0) {
      return true;
    }
    return queueEntry.requeueAttempts < this.options.maxRequeues;
  }
  /** @internal */
  _failDeliveryOnConnectionClose(connection) {
    if (connection.queueEntry && connection.queueEntry.callback) {
      try {
        const err = new Error("Reached maximum number of retries after connection was closed");
        err.code = ECONNECTION;
        connection.queueEntry.callback(err);
      } catch (E) {
        this.logger.error({
          err: E,
          tnx: "callback",
          messageId: connection.queueEntry.messageId,
          cid: connection.id
        }, "Callback error for #%s: %s", connection.id, E.message);
      }
      connection.queueEntry = false;
    }
  }
  /** @internal */
  _requeueEntryOnConnectionClose(connection) {
    const delay = Math.min(REQUEUE_BASE_DELAY * 2 ** connection.queueEntry.requeueAttempts, REQUEUE_MAX_DELAY);
    connection.queueEntry.requeueAttempts += 1;
    this.logger.debug({
      tnx: "pool",
      cid: connection.id,
      messageId: connection.queueEntry.messageId,
      action: "requeue"
    }, "Re-queued message <%s> for #%s. Attempt: #%s", connection.queueEntry.messageId, connection.id, connection.queueEntry.requeueAttempts);
    this._queue.unshift(connection.queueEntry);
    connection.queueEntry = false;
    return delay;
  }
  /**
   * Continue to process message if the pool hasn't closed
   * @internal
   */
  _continueProcessing() {
    if (this._closed) {
      this.close();
    } else {
      setTimeout(() => this._processMessages(), 100);
    }
  }
  /**
   * Remove resource from pool
   *
   * @param connection The PoolResource to remove
   * @internal
   */
  _removeConnection(connection) {
    const index = this._connections.indexOf(connection);
    if (index !== -1) {
      this._connections.splice(index, 1);
    }
  }
  /**
   * Checks if connections have hit current rate limit and if so, queues the availability callback
   *
   * @param callback Callback function to run once rate limiter has been cleared
   * @internal
   */
  _checkRateLimit(callback) {
    if (!this._rateLimit.limit) {
      return callback();
    }
    const now = Date.now();
    if (this._rateLimit.counter < this._rateLimit.limit) {
      return callback();
    }
    this._rateLimit.waiting.push(callback);
    if (this._rateLimit.checkpoint <= now - this._rateLimit.delta) {
      return this._clearRateLimit();
    }
    if (!this._rateLimit.timeout) {
      this._rateLimit.timeout = setTimeout(() => this._clearRateLimit(), this._rateLimit.delta - (now - this._rateLimit.checkpoint));
      this._rateLimit.checkpoint = now;
    }
  }
  /**
   * Clears current rate limit limitation and runs paused callback
   * @internal
   */
  _clearRateLimit() {
    clearTimeout(this._rateLimit.timeout);
    this._rateLimit.timeout = null;
    this._rateLimit.counter = 0;
    this._rateLimit.checkpoint = false;
    while (this._rateLimit.waiting.length) {
      const cb = this._rateLimit.waiting.shift();
      setImmediate(cb);
    }
  }
  /**
   * Returns true if there are free slots in the queue
   */
  isIdle() {
    return this.idling;
  }
  /**
   * Counts the messages the pool has not finished with yet: the ones waiting in the queue
   * plus the ones a connection is transmitting right now. isIdle() only tells whether the
   * pool can take another message, it is already true while a message is still being sent,
   * so use this to check that nothing would be lost by closing the pool. A message that is
   * re-queued after its connection dropped is counted until its callback runs, also while it waits to be put back on the queue, and
   * it is no longer counted by the time its callback runs.
   *
   * @returns Number of queued and in-flight messages
   */
  pendingCount() {
    return this._pending;
  }
  verify(callback) {
    let promise;
    if (!callback) {
      promise = new Promise((resolve3, reject) => {
        callback = callbackPromise(resolve3, reject);
      });
    }
    const done = callback;
    const auth = new PoolResource(this).auth;
    const connectStartedAt = Date.now();
    this.getSocket(Object.assign({}, this.options, { connectStartedAt }), (err, socketOptions) => {
      if (err) {
        return done(err);
      }
      let options = this.options;
      if (socketOptions && socketOptions.connection) {
        this.logger.info({
          tnx: "proxy",
          remoteAddress: socketOptions.connection.remoteAddress,
          remotePort: socketOptions.connection.remotePort,
          destHost: options.host || "",
          destPort: options.port || "",
          action: "connected"
        }, "Using proxied socket from %s:%s to %s:%s", socketOptions.connection.remoteAddress, socketOptions.connection.remotePort, options.host || "", options.port || "");
        options = Object.assign(assign(false, options), socketOptions);
      }
      const connection = new smtp_connection_default(options);
      connection._connectStartedAt = connectStartedAt;
      let returned = false;
      connection.once("error", (err2) => {
        if (returned) {
          return;
        }
        returned = true;
        connection.close();
        return done(err2);
      });
      connection.once("end", () => {
        if (returned) {
          return;
        }
        returned = true;
        return done(new Error("Connection closed"));
      });
      const finalize = () => {
        if (returned) {
          return;
        }
        returned = true;
        connection.quit();
        return done(null, true);
      };
      connection.connect((err2) => {
        if (returned) {
          return;
        }
        if (err2) {
          returned = true;
          connection.close();
          return done(err2);
        }
        if (auth && (connection.allowsAuth || options.forceAuth)) {
          connection.login(auth, (err3) => {
            if (returned) {
              return;
            }
            if (err3) {
              returned = true;
              connection.close();
              return done(err3);
            }
            finalize();
          });
        } else if (!auth && connection.allowsAuth && options.forceAuth) {
          const err3 = new Error("Authentication info was not provided");
          err3.code = ENOAUTH;
          returned = true;
          connection.close();
          return done(err3);
        } else {
          finalize();
        }
      });
    });
    return promise;
  }
};
var smtp_pool_default = SMTPPool;

// node_modules/nodemailer/dist/esm/smtp-transport/index.js
import { EventEmitter as EventEmitter5 } from "node:events";
var MESSAGE_AUTH_KEYS = ["type", "user", "pass", "accessToken", "refreshToken", "expires"];
var SMTPTransport = class extends EventEmitter5 {
  constructor(options) {
    super();
    options = options || {};
    if (typeof options === "string") {
      options = {
        url: options
      };
    }
    let urlData;
    let service = options.service;
    if (typeof options.getSocket === "function") {
      this.getSocket = options.getSocket;
    }
    if (options.url) {
      urlData = parseConnectionUrl(options.url);
      service = service || urlData.service;
    }
    this.options = assign(
      false,
      // create new object
      options,
      // regular options
      urlData,
      // url options
      service && wellKnown(service)
      // wellknown options
    );
    this.logger = getLogger(this.options, {
      component: this.options.component || "smtp-transport"
    });
    this.name = "SMTP";
    this.version = version + "[client:" + version + "]";
    if (this.options.auth) {
      this.auth = this.getAuth({});
    }
  }
  /**
   * Placeholder function for creating proxy sockets. This method immediatelly returns
   * without a socket
   *
   * @param options Connection options
   * @param callback Callback function to run with the socket keys
   */
  getSocket(options, callback) {
    setImmediate(() => callback(null, false));
  }
  getAuth(authOpts) {
    if (!authOpts) {
      if (this.auth && this.auth.oauth2 && this.mailer) {
        this.auth.oauth2.provisionCallback = this.mailer.get("oauth2_provision_cb") || this.auth.oauth2.provisionCallback;
      }
      return this.auth;
    }
    const authData = Object.assign({}, this.options.auth && typeof this.options.auth === "object" ? this.options.auth : {});
    if (typeof authOpts === "object") {
      copyOwnKeys(authData, authOpts, (key) => !MESSAGE_AUTH_KEYS.includes(key));
    }
    if (Object.keys(authData).length === 0) {
      return false;
    }
    switch ((authData.type || "").toString().toUpperCase()) {
      case "OAUTH2": {
        if (!authData.service && !authData.user) {
          return false;
        }
        const oauth2 = new xoauth2_default(authData, this.logger);
        oauth2.provisionCallback = this.mailer && this.mailer.get("oauth2_provision_cb") || oauth2.provisionCallback;
        oauth2.on("token", (token) => this.mailer.emit("token", token));
        oauth2.on("error", (err) => this.emit("error", err));
        return {
          type: "OAUTH2",
          user: authData.user,
          oauth2,
          method: "XOAUTH2"
        };
      }
      default:
        return {
          type: (authData.type || "").toString().toUpperCase() || "LOGIN",
          user: authData.user,
          credentials: {
            user: authData.user || "",
            pass: authData.pass,
            options: authData.options
          },
          method: (authData.method || "").trim().toUpperCase() || this.options.authMethod || false
        };
    }
  }
  /**
   * Sends an e-mail using the selected settings
   *
   * @param mail Mail object
   * @param callback Callback function
   */
  send(mail, callback) {
    const connectStartedAt = Date.now();
    this.getSocket(Object.assign({}, this.options, { connectStartedAt }), (err, socketOptions) => {
      if (err) {
        return callback(err);
      }
      let returned = false;
      let options = this.options;
      if (socketOptions && socketOptions.connection) {
        this.logger.info({
          tnx: "proxy",
          remoteAddress: socketOptions.connection.remoteAddress,
          remotePort: socketOptions.connection.remotePort,
          destHost: options.host || "",
          destPort: options.port || "",
          action: "connected"
        }, "Using proxied socket from %s:%s to %s:%s", socketOptions.connection.remoteAddress, socketOptions.connection.remotePort, options.host || "", options.port || "");
        options = Object.assign(assign(false, options), socketOptions);
      }
      const connection = new smtp_connection_default(options);
      connection._connectStartedAt = connectStartedAt;
      let perCallAuth;
      const cleanupPerCallAuth = () => {
        if (perCallAuth && perCallAuth !== this.auth && perCallAuth.oauth2) {
          perCallAuth.oauth2.removeAllListeners();
        }
        perCallAuth = null;
      };
      connection.once("error", (err2) => {
        if (returned) {
          return;
        }
        returned = true;
        cleanupPerCallAuth();
        connection.close();
        return callback(err2);
      });
      const sendMessage = () => {
        const envelope = mail.message.getEnvelope();
        const messageId = mail.message.messageId();
        const recipients = [].concat(envelope.to || []);
        if (recipients.length > 3) {
          recipients.push("...and " + recipients.splice(2).length + " more");
        }
        if (mail.data.dsn) {
          envelope.dsn = mail.data.dsn;
        }
        if (mail.data.requireTLSExtensionEnabled) {
          envelope.requireTLSExtensionEnabled = mail.data.requireTLSExtensionEnabled;
        }
        this.logger.info({
          tnx: "send",
          messageId
        }, "Sending message %s to <%s>", messageId, recipients.join(", "));
        connection.send(envelope, mail.message.createReadStream(), (err2, info) => {
          if (returned) {
            return;
          }
          returned = true;
          cleanupPerCallAuth();
          connection.close();
          if (err2) {
            this.logger.error({
              err: err2,
              tnx: "send"
            }, "Send error for %s: %s", messageId, err2.message);
            return callback(err2);
          }
          info.envelope = {
            from: envelope.from,
            to: envelope.to
          };
          info.messageId = messageId;
          try {
            return callback(null, info);
          } catch (E) {
            this.logger.error({
              err: E,
              tnx: "callback"
            }, "Callback error for %s: %s", messageId, E.message);
          }
        });
      };
      connection.connect((err2) => {
        if (returned) {
          return;
        }
        if (err2) {
          returned = true;
          connection.close();
          return callback(err2);
        }
        perCallAuth = this.getAuth(mail.data.auth);
        if (perCallAuth && (connection.allowsAuth || options.forceAuth)) {
          connection.login(perCallAuth, (err3) => {
            cleanupPerCallAuth();
            if (returned) {
              return;
            }
            if (err3) {
              returned = true;
              connection.close();
              return callback(err3);
            }
            sendMessage();
          });
        } else {
          sendMessage();
        }
      });
    });
  }
  verify(callback) {
    let promise;
    if (!callback) {
      promise = new Promise((resolve3, reject) => {
        callback = callbackPromise(resolve3, reject);
      });
    }
    const done = callback;
    const connectStartedAt = Date.now();
    this.getSocket(Object.assign({}, this.options, { connectStartedAt }), (err, socketOptions) => {
      if (err) {
        return done(err);
      }
      let options = this.options;
      if (socketOptions && socketOptions.connection) {
        this.logger.info({
          tnx: "proxy",
          remoteAddress: socketOptions.connection.remoteAddress,
          remotePort: socketOptions.connection.remotePort,
          destHost: options.host || "",
          destPort: options.port || "",
          action: "connected"
        }, "Using proxied socket from %s:%s to %s:%s", socketOptions.connection.remoteAddress, socketOptions.connection.remotePort, options.host || "", options.port || "");
        options = Object.assign(assign(false, options), socketOptions);
      }
      const connection = new smtp_connection_default(options);
      connection._connectStartedAt = connectStartedAt;
      let returned = false;
      let perCallAuth;
      const cleanupPerCallAuth = () => {
        if (perCallAuth && perCallAuth !== this.auth && perCallAuth.oauth2) {
          perCallAuth.oauth2.removeAllListeners();
        }
        perCallAuth = null;
      };
      connection.once("error", (err2) => {
        if (returned) {
          return;
        }
        returned = true;
        cleanupPerCallAuth();
        connection.close();
        return done(err2);
      });
      connection.once("end", () => {
        if (returned) {
          return;
        }
        returned = true;
        cleanupPerCallAuth();
        return done(new Error("Connection closed"));
      });
      const finalize = () => {
        if (returned) {
          return;
        }
        returned = true;
        cleanupPerCallAuth();
        connection.quit();
        return done(null, true);
      };
      connection.connect((err2) => {
        if (returned) {
          return;
        }
        if (err2) {
          returned = true;
          connection.close();
          return done(err2);
        }
        perCallAuth = this.getAuth({});
        if (perCallAuth && (connection.allowsAuth || options.forceAuth)) {
          connection.login(perCallAuth, (err3) => {
            cleanupPerCallAuth();
            if (returned) {
              return;
            }
            if (err3) {
              returned = true;
              connection.close();
              return done(err3);
            }
            finalize();
          });
        } else if (!perCallAuth && connection.allowsAuth && options.forceAuth) {
          const err3 = new Error("Authentication info was not provided");
          err3.code = ENOAUTH;
          returned = true;
          cleanupPerCallAuth();
          connection.close();
          return done(err3);
        } else {
          finalize();
        }
      });
    });
    return promise;
  }
  /**
   * Releases resources
   */
  close() {
    if (this.auth && this.auth.oauth2) {
      this.auth.oauth2.removeAllListeners();
    }
    this.emit("close");
  }
};
var smtp_transport_default = SMTPTransport;

// node_modules/nodemailer/dist/esm/sendmail-transport/index.js
import { spawn } from "node:child_process";
import { pipeline as pipeline2 } from "node:stream";
var STDIN_ERROR_EXIT_WAIT = 1e3;
var SendmailTransport = class {
  constructor(options) {
    options = options || {};
    this._spawn = spawn;
    this.options = options;
    this.name = "Sendmail";
    this.version = version;
    this.path = "sendmail";
    this.args = false;
    this.logger = getLogger(this.options, {
      component: this.options.component || "sendmail"
    });
    if (typeof options === "string") {
      this.path = options;
    } else if (typeof options === "object") {
      if (options.path) {
        this.path = options.path;
      }
      if (Array.isArray(options.args)) {
        this.args = options.args;
      }
    }
    this.winbreak = ["win", "windows", "dos", "\r\n"].includes((options.newline || "").toString().toLowerCase());
  }
  /**
   * <p>Compiles a mailcomposer message and forwards it to handler that sends it.</p>
   *
   * @param mail MailComposer object
   * @param done Callback function to run when the sending is completed
   */
  send(mail, done) {
    mail.message.keepBcc = true;
    const envelope = mail.message.getEnvelope();
    const messageId = mail.message.messageId();
    let returned;
    const hasInvalidAddresses = [].concat(envelope.from || []).concat(envelope.to || []).some((addr) => /^"?-/.test(addr));
    if (hasInvalidAddresses) {
      const err = new Error("Can not send mail. Invalid envelope addresses.");
      err.code = ESENDMAIL;
      return done(err);
    }
    const args = this.args ? ["-i"].concat(this.args).concat(envelope.to) : ["-i"].concat(envelope.from ? ["-f", envelope.from] : []).concat(envelope.to);
    const callback = (err) => {
      if (returned) {
        return;
      }
      returned = true;
      if (typeof done === "function") {
        if (err) {
          return done(err);
        }
        return done(null, {
          envelope,
          messageId,
          response: "Messages queued for delivery"
        });
      }
    };
    let sendmail;
    try {
      sendmail = this._spawn(this.path, args);
    } catch (E) {
      this.logger.error({
        err: E,
        tnx: "spawn",
        messageId
      }, "Error occurred while spawning sendmail. %s", E.message);
      return callback(E);
    }
    if (sendmail) {
      let stream;
      const messageWritten = () => !!stream && stream.readableEnded;
      let stdinError = null;
      const release = () => {
        if (stream && !messageWritten()) {
          stream.destroy();
        }
      };
      const fail = (err) => {
        release();
        callback(err);
      };
      sendmail.on("error", (err) => {
        this.logger.error({
          err,
          tnx: "spawn",
          messageId
        }, "Error occurred when sending message %s. %s", messageId, err.message);
        fail(err);
      });
      const onExit = (code, signal) => {
        let err = null;
        if (code) {
          err = new Error(code === 127 ? "Sendmail command not found, process exited with code " + code : "Sendmail exited with code " + code);
        } else if (signal) {
          err = new Error("Sendmail was terminated by " + signal);
        } else if (!messageWritten()) {
          err = new Error("Sendmail exited before the message was written");
        } else if (stdinError) {
          err = stdinError;
        }
        if (!err) {
          return callback();
        }
        err.code = err.code || ESENDMAIL;
        this.logger.error({
          err,
          tnx: "stdin",
          messageId
        }, "Error sending message %s to sendmail. %s", messageId, err.message);
        fail(err);
      };
      sendmail.once("exit", onExit);
      sendmail.once("close", onExit);
      sendmail.stdin.on("error", (err) => {
        this.logger.error({
          err,
          tnx: "stdin",
          messageId
        }, "Error occurred when piping message %s to sendmail. %s", messageId, err.message);
        if (stdinError) {
          return;
        }
        stdinError = err;
        release();
        const exitTimer = setTimeout(() => fail(err), STDIN_ERROR_EXIT_WAIT);
        sendmail.once("exit", () => clearTimeout(exitTimer));
      });
      const recipients = [].concat(envelope.to || []);
      if (recipients.length > 3) {
        recipients.push("...and " + recipients.splice(2).length + " more");
      }
      this.logger.info({
        tnx: "send",
        messageId
      }, "Sending message %s to <%s>", messageId, recipients.join(", "));
      const sourceStream = mail.message.createReadStream();
      stream = sourceStream;
      if (this.options.newline) {
        stream = pipeline2(sourceStream, this.winbreak ? new LeWindows() : new LeUnix(), () => false);
      }
      stream.once("error", (err) => {
        this.logger.error({
          err,
          tnx: "stdin",
          messageId
        }, "Error occurred when generating message %s. %s", messageId, err.message);
        sendmail.kill("SIGINT");
        callback(err);
      });
      stream.pipe(sendmail.stdin);
    } else {
      const err = new Error("sendmail was not found");
      err.code = ESENDMAIL;
      return callback(err);
    }
  }
};
var sendmail_transport_default = SendmailTransport;

// node_modules/nodemailer/dist/esm/stream-transport/index.js
var StreamTransport = class {
  constructor(options) {
    options = options || {};
    this.options = options;
    this.name = "StreamTransport";
    this.version = version;
    this.logger = getLogger(this.options, {
      component: this.options.component || "stream-transport"
    });
    this.winbreak = ["win", "windows", "dos", "\r\n"].includes((options.newline || "").toString().toLowerCase());
  }
  /**
   * Compiles a mailcomposer message and forwards it to handler that sends it
   *
   * @param mail MailComposer object
   * @param done Callback function to run when the sending is completed
   */
  send(mail, done) {
    mail.message.keepBcc = true;
    const envelope = mail.message.getEnvelope();
    const messageId = mail.message.messageId();
    const recipients = [].concat(envelope.to || []);
    if (recipients.length > 3) {
      recipients.push("...and " + recipients.splice(2).length + " more");
    }
    this.logger.info({
      tnx: "send",
      messageId
    }, "Sending message %s to <%s> using %s line breaks", messageId, recipients.join(", "), this.winbreak ? "<CR><LF>" : "<LF>");
    setImmediate(() => {
      let stream;
      try {
        stream = mail.message.createReadStream();
        if (this.options.newline) {
          const sourceStream = stream;
          stream = sourceStream.pipe(this.winbreak ? new LeWindows() : new LeUnix());
          sourceStream.once("error", (err) => stream.emit("error", err));
        }
      } catch (E) {
        this.logger.error({
          err: E,
          tnx: "send",
          messageId
        }, "Creating send stream failed for %s. %s", messageId, E.message);
        return done(E);
      }
      if (!this.options.buffer) {
        stream.once("error", (err) => {
          this.logger.error({
            err,
            tnx: "send",
            messageId
          }, "Failed creating message for %s. %s", messageId, err.message);
        });
        return done(null, {
          envelope,
          messageId,
          message: stream
        });
      }
      const chunks = [];
      let chunklen = 0;
      stream.on("readable", () => {
        let chunk;
        while ((chunk = stream.read()) !== null) {
          chunks.push(chunk);
          chunklen += chunk.length;
        }
      });
      stream.once("error", (err) => {
        this.logger.error({
          err,
          tnx: "send",
          messageId
        }, "Failed creating message for %s. %s", messageId, err.message);
        return done(err);
      });
      stream.on("end", () => done(null, {
        envelope,
        messageId,
        message: Buffer.concat(chunks, chunklen)
      }));
    });
  }
};
var stream_transport_default = StreamTransport;

// node_modules/nodemailer/dist/esm/json-transport/index.js
var JSONTransport = class {
  constructor(options) {
    options = options || {};
    this.options = options;
    this.name = "JSONTransport";
    this.version = version;
    this.logger = getLogger(this.options, {
      component: this.options.component || "json-transport"
    });
  }
  /**
   * <p>Compiles a mailcomposer message and forwards it to handler that sends it.</p>
   *
   * @param mail MailComposer object
   * @param done Callback function to run when the sending is completed
   */
  send(mail, done) {
    mail.message.keepBcc = true;
    const envelope = mail.message.getEnvelope();
    const messageId = mail.message.messageId();
    const recipients = [].concat(envelope.to || []);
    if (recipients.length > 3) {
      recipients.push("...and " + recipients.splice(2).length + " more");
    }
    this.logger.info({
      tnx: "send",
      messageId
    }, "Composing JSON structure of %s to <%s>", messageId, recipients.join(", "));
    setImmediate(() => {
      mail.normalize((err, data) => {
        if (err) {
          this.logger.error({
            err,
            tnx: "send",
            messageId
          }, "Failed building JSON structure for %s. %s", messageId, err.message);
          return done(err);
        }
        delete data.envelope;
        delete data.normalizedHeaders;
        return done(null, {
          envelope,
          messageId,
          message: this.options.skipEncoding ? data : JSON.stringify(data)
        });
      });
    });
  }
};
var json_transport_default = JSONTransport;

// node_modules/nodemailer/dist/esm/ses-transport/index.js
import EventEmitter6 from "node:events";
function tagSesError(err) {
  if (err && typeof err === "object" && !err.code) {
    err.code = ESES;
  }
  return err;
}
var SESTransport = class extends EventEmitter6 {
  constructor(options) {
    super();
    if (!options || !options.SES || !options.SES.sesClient) {
      const error3 = new Error("Missing SES configuration, expecting { sesClient, SendEmailCommand } from @aws-sdk/client-sesv2, see https://nodemailer.com/transports/ses/");
      error3.code = ECONFIG;
      throw error3;
    }
    this.options = options;
    this.ses = this.options.SES;
    this.name = "SESTransport";
    this.version = version;
    this.logger = getLogger(this.options, {
      component: this.options.component || "ses-transport"
    });
  }
  getRegion(cb) {
    if (this.ses.sesClient.config && typeof this.ses.sesClient.config.region === "function") {
      this.ses.sesClient.config.region().then((region) => cb(null, region), (err) => cb(err));
      return;
    }
    return cb(null, false);
  }
  /**
   * Compiles a mailcomposer message and forwards it to SES
   *
   * @param mail MailComposer object
   * @param callback Callback function to run when the sending is completed
   */
  send(mail, callback) {
    let fromHeader = mail.message._headers.find((header) => /^from$/i.test(header.key));
    if (fromHeader) {
      const mimeNode = new mime_node_default("text/plain");
      fromHeader = mimeNode._convertAddresses(mimeNode._parseAddresses(fromHeader.value));
    }
    const envelope = mail.message.getEnvelope();
    const messageId = mail.message.messageId();
    const recipients = [].concat(envelope.to || []);
    if (recipients.length > 3) {
      recipients.push("...and " + recipients.splice(2).length + " more");
    }
    this.logger.info({
      tnx: "send",
      messageId
    }, "Sending message %s to <%s>", messageId, recipients.join(", "));
    const getRawMessage = (next) => {
      if (!mail.data._dkim) {
        mail.data._dkim = {};
      }
      if (mail.data._dkim.skipFields && typeof mail.data._dkim.skipFields === "string") {
        mail.data._dkim.skipFields += ":date:message-id";
      } else {
        mail.data._dkim.skipFields = "date:message-id";
      }
      const sourceStream = mail.message.createReadStream();
      const stream = sourceStream.pipe(new LeWindows());
      const chunks = [];
      let chunklen = 0;
      stream.on("readable", () => {
        let chunk;
        while ((chunk = stream.read()) !== null) {
          chunks.push(chunk);
          chunklen += chunk.length;
        }
      });
      sourceStream.once("error", (err) => stream.emit("error", err));
      stream.once("error", (err) => next(err));
      stream.once("end", () => next(null, Buffer.concat(chunks, chunklen)));
    };
    setImmediate(() => getRawMessage((err, raw) => {
      if (err) {
        this.logger.error({
          err,
          tnx: "send",
          messageId
        }, "Failed creating message for %s. %s", messageId, err.message);
        return callback(err);
      }
      const sesMessage = copyOwnKeys({
        Content: {
          Raw: {
            // required
            Data: raw
            // required
          }
        },
        FromEmailAddress: fromHeader || envelope.from,
        Destination: {
          ToAddresses: envelope.to
        }
      }, mail.data.ses);
      this.getRegion((err2, region) => {
        if (err2 || !region) {
          region = "us-east-1";
        }
        let sendPromise;
        try {
          const command = new this.ses.SendEmailCommand(sesMessage);
          sendPromise = this.ses.sesClient.send(command);
        } catch (err3) {
          tagSesError(err3);
          this.logger.error({
            err: err3,
            tnx: "send"
          }, "Send error for %s: %s", messageId, err3.message);
          setImmediate(() => callback(err3));
          return;
        }
        sendPromise.then((data) => {
          if (region === "us-east-1") {
            region = "email";
          }
          const info = {
            envelope: {
              from: envelope.from,
              to: envelope.to
            },
            messageId: "<" + data.MessageId + (!/@/.test(data.MessageId) ? "@" + region + ".amazonses.com" : "") + ">",
            response: data.MessageId,
            raw
          };
          setImmediate(() => callback(null, info));
        }).catch((err3) => {
          tagSesError(err3);
          this.logger.error({
            err: err3,
            tnx: "send"
          }, "Send error for %s: %s", messageId, err3.message);
          setImmediate(() => callback(err3));
        });
      });
    }));
  }
  verify(callback) {
    let promise;
    if (!callback) {
      promise = new Promise((resolve3, reject) => {
        callback = callbackPromise(resolve3, reject);
      });
    }
    const done = callback;
    const cb = (err) => {
      if (err && !["InvalidParameterValue", "MessageRejected"].includes(err.code || err.Code || err.name)) {
        return done(tagSesError(err));
      }
      return done(null, true);
    };
    const sesMessage = {
      Content: {
        Raw: {
          Data: Buffer.from("From: <invalid@invalid>\r\nTo: <invalid@invalid>\r\n Subject: Invalid\r\n\r\nInvalid")
        }
      },
      FromEmailAddress: "invalid@invalid",
      Destination: {
        ToAddresses: ["invalid@invalid"]
      }
    };
    this.getRegion(() => {
      let sendPromise;
      try {
        const command = new this.ses.SendEmailCommand(sesMessage);
        sendPromise = this.ses.sesClient.send(command);
      } catch (err) {
        setImmediate(() => cb(err));
        return;
      }
      sendPromise.then(() => setImmediate(() => cb(null))).catch((err) => setImmediate(() => cb(err)));
    });
    return promise;
  }
};
var ses_transport_default = SESTransport;

// node_modules/nodemailer/dist/esm/nodemailer.js
var etherealApi = () => (process.env.ETHEREAL_API || "https://api.nodemailer.com").replace(/\/+$/, "");
var etherealWeb = () => (process.env.ETHEREAL_WEB || "https://ethereal.email").replace(/\/+$/, "");
var etherealApiKey = () => (process.env.ETHEREAL_API_KEY || "").replace(/\s*/g, "") || null;
var etherealCache = () => ["true", "yes", "y", "1"].includes((process.env.ETHEREAL_CACHE || "yes").toString().trim().toLowerCase());
var testAccount = false;
function createTransport(transporter, defaults) {
  let options;
  if (
    // provided transporter is a configuration object, not transporter plugin
    typeof transporter === "object" && typeof transporter.send !== "function" || // provided transporter looks like a connection url
    typeof transporter === "string" && /^(smtps?|direct):/i.test(transporter)
  ) {
    const urlConfig = typeof transporter === "string" ? transporter : transporter.url;
    if (urlConfig) {
      const parsed = parseConnectionUrl(urlConfig);
      options = typeof transporter === "object" ? assign(false, copyOwnKeys({}, transporter, (key) => key === "url"), parsed) : parsed;
    } else {
      options = transporter;
    }
    if (options.pool) {
      transporter = new smtp_pool_default(options);
    } else if (options.sendmail) {
      transporter = new sendmail_transport_default(options);
    } else if (options.streamTransport) {
      transporter = new stream_transport_default(options);
    } else if (options.jsonTransport) {
      transporter = new json_transport_default(options);
    } else if (options.SES) {
      const ses = options.SES;
      if (ses.ses && ses.aws) {
        const error3 = new Error("Using legacy SES configuration, expecting @aws-sdk/client-sesv2, see https://nodemailer.com/transports/ses/");
        error3.code = ECONFIG;
        throw error3;
      }
      transporter = new ses_transport_default(options);
    } else {
      transporter = new smtp_transport_default(options);
    }
  }
  return new mailer_default(transporter, options, defaults);
}
function createTestAccount(apiUrl, callback) {
  let promise;
  if (!callback && typeof apiUrl === "function") {
    callback = apiUrl;
    apiUrl = false;
  }
  if (!callback) {
    promise = new Promise((resolve3, reject) => {
      callback = callbackPromise(resolve3, reject);
    });
  }
  const done = callback;
  if (etherealCache() && testAccount) {
    setImmediate(() => done(null, testAccount));
    return promise;
  }
  apiUrl = apiUrl || etherealApi();
  const chunks = [];
  let chunklen = 0;
  const requestHeaders = {};
  const requestBody = {
    requestor: name,
    version
  };
  const apiKey = etherealApiKey();
  if (apiKey) {
    requestHeaders.Authorization = "Bearer " + apiKey;
  }
  const fetchOptions = {
    contentType: "application/json",
    method: "POST",
    headers: requestHeaders,
    body: Buffer.from(JSON.stringify(requestBody))
  };
  if (/^https:/i.test(apiUrl)) {
    fetchOptions.tls = { rejectUnauthorized: true };
  }
  const req = fetch_default(apiUrl + "/user", fetchOptions);
  req.on("readable", () => {
    let chunk;
    while ((chunk = req.read()) !== null) {
      chunks.push(chunk);
      chunklen += chunk.length;
    }
  });
  req.once("error", (err) => done(err));
  req.once("end", () => {
    const res = Buffer.concat(chunks, chunklen);
    let data;
    try {
      data = JSON.parse(res.toString());
    } catch (E) {
      return done(E);
    }
    if (data.status !== "success" || data.error) {
      return done(new Error(data.error || "Request failed"));
    }
    delete data.status;
    testAccount = data;
    done(null, testAccount);
  });
  return promise;
}
function getTestMessageUrl(info) {
  if (!info || !info.response) {
    return false;
  }
  const infoProps = /* @__PURE__ */ new Map();
  const response = info.response.toString();
  if (response.length > 2 && response.charAt(response.length - 1) === "]") {
    const open = response.indexOf("[", response.lastIndexOf("]", response.length - 2) + 1);
    if (open >= 0 && open < response.length - 2) {
      const props = response.substring(open + 1, response.length - 1);
      props.replace(/\b([A-Z0-9]+)=([^\s]+)/g, (m, key, value) => {
        infoProps.set(key, value);
        return m;
      });
    }
  }
  if (infoProps.has("STATUS") && infoProps.has("MSGID")) {
    return (testAccount && testAccount.web || etherealWeb()) + "/message/" + infoProps.get("MSGID");
  }
  return false;
}
var nodemailer = {
  createTransport,
  createTestAccount,
  getTestMessageUrl
};
var nodemailer_default = nodemailer;

// backend/mailer.ts
import fs5 from "node:fs";
function getMailerConfig() {
  const user = process.env.SMTP_USER || process.env.EMAIL_USER || "info@codecasticgh.com";
  const pass = process.env.SMTP_PASS || process.env.EMAIL_PASSWORD || "";
  const host = process.env.SMTP_HOST || process.env.EMAIL_HOST || "localhost";
  const port = Number(process.env.SMTP_PORT || process.env.EMAIL_PORT) || (pass ? 465 : 25);
  const secure = port === 465;
  return { host, port, secure, user, pass };
}
function createTransporters() {
  const config = getMailerConfig();
  const list = [];
  if (config.pass) {
    list.push({
      name: `Authenticated SMTP (${config.host}:${config.port})`,
      transport: nodemailer_default.createTransport({
        host: config.host,
        port: config.port,
        secure: config.secure,
        auth: {
          user: config.user,
          pass: config.pass
        },
        tls: {
          rejectUnauthorized: false
        }
      })
    });
  }
  list.push({
    name: "Local cPanel Exim (localhost:25)",
    transport: nodemailer_default.createTransport({
      host: "127.0.0.1",
      port: 25,
      secure: false,
      ignoreTLS: true,
      tls: {
        rejectUnauthorized: false
      }
    })
  });
  if (fs5.existsSync("/usr/sbin/sendmail")) {
    list.push({
      name: "Local Sendmail (/usr/sbin/sendmail)",
      transport: nodemailer_default.createTransport({
        sendmail: true,
        newline: "unix",
        path: "/usr/sbin/sendmail"
      })
    });
  }
  return list;
}
async function sendContactNotification({
  name: name2,
  email,
  phone,
  topic,
  message
}) {
  const config = getMailerConfig();
  const to = process.env.NOTIFY_EMAIL || "info@codecasticgh.com";
  const transporters = createTransporters();
  const mailOptions = {
    from: `"Codecastic GH Contact" <${config.user}>`,
    to,
    replyTo: `"${name2}" <${email}>`,
    subject: `[New Website Inquiry] ${topic} - from ${name2}`,
    text: `New contact form submission on Codecastic GH:

Sender: ${name2}
Email: ${email}
Phone: ${phone || "Not provided"}
Topic: ${topic}

Message:
${message}

---
Reply directly to this email or sign in to your ExamHub Admin Panel.`,
    html: `
            <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 8px; background: #ffffff;">
                <div style="border-bottom: 2px solid #364c83; padding-bottom: 12px; margin-bottom: 16px;">
                    <h2 style="color: #364c83; margin: 0; font-size: 20px;">Codecastic GH - Website Inquiry</h2>
                    <span style="font-size: 12px; color: #64748b;">Delivered to ${to}</span>
                </div>
                <table style="width: 100%; border-collapse: collapse; margin-bottom: 16px; font-size: 14px;">
                    <tr>
                        <td style="padding: 6px 0; color: #64748b; width: 100px;"><strong>Sender:</strong></td>
                        <td style="padding: 6px 0; color: #0f172a; font-weight: 600;">${name2}</td>
                    </tr>
                    <tr>
                        <td style="padding: 6px 0; color: #64748b;"><strong>Email:</strong></td>
                        <td style="padding: 6px 0;"><a href="mailto:${email}" style="color: #364c83; font-weight: 600;">${email}</a></td>
                    </tr>
                    <tr>
                        <td style="padding: 6px 0; color: #64748b;"><strong>Phone:</strong></td>
                        <td style="padding: 6px 0; color: #0f172a;">${phone || "Not provided"}</td>
                    </tr>
                    <tr>
                        <td style="padding: 6px 0; color: #64748b;"><strong>Topic:</strong></td>
                        <td style="padding: 6px 0; color: #0f172a; font-weight: bold;">${topic}</td>
                    </tr>
                </table>
                <div style="background-color: #f8fafc; border-left: 4px solid #364c83; padding: 14px; border-radius: 4px; font-size: 14px; line-height: 1.6; color: #1e293b; margin-bottom: 20px; white-space: pre-wrap;">
${message}
                </div>
                <div style="font-size: 12px; color: #94a3b8; border-top: 1px solid #e2e8f0; padding-top: 12px;">
                    <p style="margin: 0;">Hit <strong>Reply</strong> to email this visitor directly, or manage messages in your ExamHub Admin Panel at <a href="https://codecasticgh.com/#/exam-hub" style="color: #364c83;">codecasticgh.com</a>.</p>
                </div>
            </div>
        `
  };
  let lastError = null;
  for (const { name: tName, transport } of transporters) {
    try {
      await transport.sendMail(mailOptions);
      console.log(`[Mailer] Contact notification delivered to ${to} via ${tName}`);
      return true;
    } catch (err) {
      console.warn(`[Mailer] Attempt via ${tName} failed:`, err?.message || err);
      lastError = err;
    }
  }
  console.error("[Mailer] All delivery attempts failed. Message is saved safely in database.", lastError?.message || lastError);
  return false;
}
async function sendDirectReply({
  to,
  toName,
  subject,
  replyMessage,
  originalMessage
}) {
  const config = getMailerConfig();
  const transporters = createTransporters();
  const mailOptions = {
    from: `"Codecastic GH" <${config.user}>`,
    to,
    replyTo: config.user,
    subject: subject.startsWith("Re:") ? subject : `Re: ${subject}`,
    text: `${replyMessage}

---
Original Message from ${toName}:
${originalMessage || ""}

Codecastic GH Team
info@codecasticgh.com
https://codecasticgh.com`,
    html: `
            <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 8px; background: #ffffff;">
                <div style="border-bottom: 2px solid #364c83; padding-bottom: 12px; margin-bottom: 16px;">
                    <h2 style="color: #364c83; margin: 0; font-size: 18px;">Codecastic GH</h2>
                    <span style="font-size: 12px; color: #64748b;">Official Response &middot; ${config.user}</span>
                </div>
                <div style="font-size: 14px; line-height: 1.6; color: #0f172a; margin-bottom: 20px; white-space: pre-wrap;">
${replyMessage}
                </div>
                ${originalMessage ? `
                    <div style="background-color: #f8fafc; border-left: 3px solid #cbd5e1; padding: 10px 14px; font-size: 12px; color: #64748b; margin-bottom: 20px; white-space: pre-wrap;">
                        <strong style="color: #475569;">Original Inquiry from ${toName}:</strong><br/>
${originalMessage}
                    </div>
                ` : ""}
                <div style="font-size: 12px; color: #94a3b8; border-top: 1px solid #e2e8f0; padding-top: 12px;">
                    <p style="margin: 0;">Codecastic GH &middot; Empowering Education &amp; Digital Solutions &middot; <a href="https://codecasticgh.com" style="color: #364c83;">codecasticgh.com</a></p>
                </div>
            </div>
        `
  };
  let lastError = null;
  for (const { name: tName, transport } of transporters) {
    try {
      await transport.sendMail(mailOptions);
      console.log(`[Mailer] Direct reply sent from ${config.user} to ${to} via ${tName}`);
      return true;
    } catch (err) {
      console.warn(`[Mailer] Direct reply attempt via ${tName} failed:`, err?.message || err);
      lastError = err;
    }
  }
  throw new Error(
    lastError?.message || "Could not send reply email. Please ensure SMTP_PASS is configured in cPanel Node.js environment variables."
  );
}

// backend/schoolHub.ts
import crypto9 from "node:crypto";
function isSystemSuperAdmin(u) {
  if (!u || typeof u !== "object") return false;
  const em = String(u.email || "").trim().toLowerCase();
  const role = String(u.role || "").toLowerCase();
  const adminRole = String(u.adminRole || "").toLowerCase();
  return Boolean(
    em === "anibrikamark@gmail.com" || u.isSuperAdmin || role === "superadmin" || adminRole === "superadmin"
  );
}
function normalizeLevelKey(lvl) {
  const s = String(lvl ?? "").trim().toUpperCase();
  if (!s) return "";
  const m = s.match(/^(?:BASIC\s*|B\s*)?([4-9])$/);
  if (m) return m[1];
  const shs = s.match(/^SHS\s*([1-3])$/);
  if (shs) return `SHS ${shs[1]}`;
  return s;
}
function normalizeTermKey(term) {
  const s = String(term ?? "").trim().toLowerCase();
  if (s === "2" || s === "term 2" || s === "second term" || s === "term2") return "Term 2";
  if (s === "3" || s === "term 3" || s === "third term" || s === "term3") return "Term 3";
  return "Term 1";
}
function getSchoolHubRole(u) {
  if (!u || typeof u !== "object") return "student";
  const role = String(u.role || "").toLowerCase();
  const accountType = String(u.accountType || "").toLowerCase();
  const adminRole = String(u.adminRole || "").toLowerCase();
  if (role === "school_admin" || role === "principal" || role === "admin" || role === "superadmin" || accountType === "school_admin" || accountType === "principal" || adminRole === "superadmin" || adminRole === "admin" || Boolean(u.isSuperAdmin)) {
    return "principal";
  }
  if (role === "teacher" || accountType === "teacher" || Boolean(u.isTeacher) || u.gradeLevel === "TEACHER" || Boolean(u.teacherCode) || Array.isArray(u.assignedSubjects) && u.assignedSubjects.length > 0) {
    return "teacher";
  }
  if (role === "parent" || accountType === "parent") {
    return "parent";
  }
  return "student";
}
function calcGradeMetrics(caScore, examScore) {
  const ca = Math.max(0, Math.min(40, Number(caScore) || 0));
  const exam = Math.max(0, Math.min(60, Number(examScore) || 0));
  const total = Math.round((ca + exam) * 10) / 10;
  let letter = "F";
  let gpa = 0;
  let remark = "Needs Improvement";
  if (total >= 80) {
    letter = "A";
    gpa = 4;
    remark = "Excellent";
  } else if (total >= 70) {
    letter = "B+";
    gpa = 3.5;
    remark = "Very Good";
  } else if (total >= 60) {
    letter = "B";
    gpa = 3;
    remark = "Good";
  } else if (total >= 50) {
    letter = "C";
    gpa = 2;
    remark = "Credit";
  } else if (total >= 40) {
    letter = "D";
    gpa = 1;
    remark = "Pass";
  }
  return { caScore: ca, examScore: exam, total, percent: total, letter, gpa, remark };
}
function computeInvoiceStatus(totalAmount, amountPaid, dueDate) {
  const paid = Number(amountPaid) || 0;
  const total = Number(totalAmount) || 0;
  if (total > 0 && paid >= total) return "Paid";
  if (paid > 0 && paid < total) return "Partial";
  if (dueDate) {
    const dueMs = Date.parse(dueDate);
    if (!Number.isNaN(dueMs) && dueMs < Date.now()) return "Overdue";
  }
  return "Unpaid";
}
function todayIso() {
  return (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
}
function createSchoolHubRoutes(deps) {
  const { db: db2, json: json2, error: error3, hashPassword: hashPassword2, publicUser: publicUser2, getUserByToken: getUserByToken2, matchesSchool: matchesSchool2, isSuperAdmin: checkSuperAdminCode } = deps;
  async function checkSuperAdminAuth(tokenOrPasscode, user) {
    if (user && isSystemSuperAdmin(user)) return true;
    if (checkSuperAdminCode && tokenOrPasscode) {
      return await checkSuperAdminCode(tokenOrPasscode);
    }
    return false;
  }
  async function getSchoolActiveTerm(user) {
    const { items: schools } = await db2.list("schools", { limit: 500 });
    const school = schools.find(
      (s) => user?.schoolId && s.id === user.schoolId || user?.schoolCode && String(s.code || "").toUpperCase() === String(user.schoolCode || "").toUpperCase()
    );
    return normalizeTermKey(school?.activeTerm || "Term 1");
  }
  async function requireAuth(b, allowedRoles) {
    const user = await getUserByToken2(b?.token);
    if (!user) return { err: error3("Not signed in. Please sign in to School Hub.", 401) };
    const hubRole = getSchoolHubRole(user);
    if (allowedRoles && !allowedRoles.includes(hubRole)) {
      return {
        err: error3(
          `Access denied. This action requires ${allowedRoles.join(" or ")} permissions.`,
          403
        )
      };
    }
    return { user, hubRole };
  }
  function getLinkedStudentIds(parentUser, allUsers) {
    const explicit = Array.isArray(parentUser.linkedStudentIds) ? parentUser.linkedStudentIds.map((x) => String(x)) : [];
    const pEmail = String(parentUser.email || "").trim().toLowerCase();
    const byGuardianEmail = allUsers.filter(
      (u) => getSchoolHubRole(u) === "student" && pEmail && String(u.guardianEmail || "").trim().toLowerCase() === pEmail
    ).map((u) => String(u.id));
    return Array.from(/* @__PURE__ */ new Set([...explicit, ...byGuardianEmail]));
  }
  function scopeSchoolUsers(allUsers, currentUser) {
    const sId = String(currentUser.schoolId || "");
    const sCode = String(currentUser.schoolCode || "");
    const sName = String(currentUser.schoolName || "");
    if (!sId && !sCode && !sName) return allUsers;
    return allUsers.filter((u) => matchesSchool2(u, sId, sCode, sName));
  }
  function filterBySchool(items, currentUser) {
    const sId = String(currentUser.schoolId || "");
    const sCode = String(currentUser.schoolCode || "");
    if (!sId && !sCode) return items;
    return items.filter(
      (item) => sId && String(item.schoolId || "") === sId || sCode && String(item.schoolCode || "").toUpperCase() === sCode.toUpperCase()
    );
  }
  return {
    /* ---------------------------------------------------------- */
    /* 0. School Registration & Demo School Bootstrap             */
    /* ---------------------------------------------------------- */
    "POST /api/school/register": [
      async (ctx) => {
        const b = ctx.body || {};
        const name2 = String(b.schoolName || "").trim();
        let code = String(b.schoolCode || "").trim().toUpperCase();
        const region = String(b.region || "Greater Accra").trim();
        const district = String(b.district || "").trim();
        const town = String(b.town || "").trim();
        const category = String(b.category || "Combined").trim();
        const adminName = String(b.adminName || "Principal").trim();
        const email = String(b.adminEmail || "").trim().toLowerCase();
        const password = String(b.adminPassword || "");
        if (!name2) return error3("School name is required", 400);
        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          return error3("Enter a valid administrator email address", 400);
        }
        if (password.length < 6) return error3("Password must be at least 6 characters", 400);
        if (!code) {
          const clean = name2.replace(/[^A-Za-z0-9]/g, "");
          const prefix = clean.slice(0, 4).toUpperCase() || "SCH";
          code = `${prefix}-${Math.floor(100 + Math.random() * 900)}`;
        }
        const { items: users } = await db2.list("users", { limit: 1e4 });
        if (users.some((u) => String(u.email || "").trim().toLowerCase() === email)) {
          return error3("An account with this email already exists. Please sign in.", 409);
        }
        const now = Date.now();
        const schoolId = crypto9.randomUUID();
        const schoolRecord = {
          id: schoolId,
          name: name2,
          code,
          region,
          district,
          town,
          category,
          adminEmail: email,
          academicYear: "2026/2027",
          activeTerm: "Term 1",
          motto: "Excellence in Learning & Character",
          createdAt: now
        };
        await db2.add("schools", [schoolRecord]);
        const adminId = crypto9.randomUUID();
        const userRecord = {
          id: adminId,
          name: adminName,
          email,
          role: "school_admin",
          accountType: "school_admin",
          schoolId,
          schoolName: name2,
          schoolCode: code,
          gradeLevel: 8,
          passwordPlain: password,
          passwordHash: hashPassword2(password),
          createdAt: now
        };
        await db2.add("users", [userRecord]);
        const token = crypto9.randomBytes(24).toString("hex");
        await db2.add("sessions", [{ userId: adminId, token, createdAt: now }]);
        return json2({ ok: true, token, school: schoolRecord, user: publicUser2(userRecord) }, 201);
      }
    ],
    "POST /api/schoolhub/demo-bootstrap": [
      async () => {
        const { items: schools } = await db2.list("schools", { limit: 500 });
        const { items: users } = await db2.list("users", { limit: 1e4 });
        const demoCode = "CMA-2026";
        let school = schools.find((s) => String(s.code || "").toUpperCase() === demoCode);
        const now = Date.now();
        if (!school) {
          school = {
            id: "school-demo-cma",
            name: "Codecastic Model Academy",
            code: demoCode,
            region: "Greater Accra",
            district: "Accra Metropolitan",
            town: "Accra",
            category: "Basic",
            adminEmail: "principal@cma.edu.gh",
            academicYear: "2026/2027",
            activeTerm: "Term 1",
            motto: "Innovating Today, Transforming Tomorrow",
            phone: "+233 30 200 1234",
            address: "Independence Ave, Accra",
            createdAt: now
          };
          await db2.add("schools", [school]);
        }
        const ensureUser = async (rec) => {
          const existing = users.find(
            (u) => String(u.email || "").trim().toLowerCase() === rec.email.toLowerCase()
          );
          if (existing) return existing;
          await db2.add("users", [rec]);
          return rec;
        };
        const principal = await ensureUser({
          id: "demo-principal-1",
          name: "Dr. Kwame Mensah (Principal)",
          email: "principal@cma.edu.gh",
          role: "school_admin",
          accountType: "school_admin",
          schoolId: school.id,
          schoolName: school.name,
          schoolCode: school.code,
          gradeLevel: 8,
          phone: "0244-100-001",
          passwordPlain: "Demo123#",
          passwordHash: hashPassword2("Demo123#"),
          createdAt: now
        });
        const teacher = await ensureUser({
          id: "demo-teacher-1",
          name: "Ms. Abena Osei",
          email: "teacher@cma.edu.gh",
          role: "teacher",
          accountType: "teacher",
          isTeacher: true,
          teacherCode: "CMA-TCH-01",
          schoolId: school.id,
          schoolName: school.name,
          schoolCode: school.code,
          gradeLevel: "TEACHER",
          assignedSubjects: ["Mathematics", "Computing", "Science"],
          assignedLevels: [7, 8, 9],
          classSections: ["Basic 8A", "Basic 9A"],
          phone: "0244-200-002",
          passwordPlain: "Demo123#",
          passwordHash: hashPassword2("Demo123#"),
          createdAt: now
        });
        const student1 = await ensureUser({
          id: "demo-student-1",
          name: "Kofi Boateng",
          email: "student@cma.edu.gh",
          studentCode: "CMA-001",
          role: "student",
          accountType: "student",
          schoolId: school.id,
          schoolName: school.name,
          schoolCode: school.code,
          gradeLevel: 8,
          classSection: "Basic 8A",
          gender: "Male",
          dob: "2012-05-14",
          admissionDate: "2024-09-10",
          guardianName: "Mrs. Akosua Boateng",
          guardianEmail: "parent@cma.edu.gh",
          guardianPhone: "0244-300-003",
          medicalNotes: "No known allergies. Mild asthma \u2014 inhaler kept in bag.",
          emergencyContact: "Mr. Yaw Boateng (0244-300-099)",
          passwordPlain: "Demo123#",
          passwordHash: hashPassword2("Demo123#"),
          createdAt: now
        });
        const student2 = await ensureUser({
          id: "demo-student-2",
          name: "Ama Boateng",
          email: "ama.student@cma.edu.gh",
          studentCode: "CMA-002",
          role: "student",
          accountType: "student",
          schoolId: school.id,
          schoolName: school.name,
          schoolCode: school.code,
          gradeLevel: 9,
          classSection: "Basic 9A",
          gender: "Female",
          dob: "2011-08-22",
          admissionDate: "2023-09-08",
          guardianName: "Mrs. Akosua Boateng",
          guardianEmail: "parent@cma.edu.gh",
          guardianPhone: "0244-300-003",
          medicalNotes: "None",
          emergencyContact: "Mrs. Akosua Boateng (0244-300-003)",
          passwordPlain: "Demo123#",
          passwordHash: hashPassword2("Demo123#"),
          createdAt: now
        });
        const parent = await ensureUser({
          id: "demo-parent-1",
          name: "Mrs. Akosua Boateng",
          email: "parent@cma.edu.gh",
          role: "parent",
          accountType: "parent",
          schoolId: school.id,
          schoolName: school.name,
          schoolCode: school.code,
          phone: "0244-300-003",
          linkedStudentIds: [student1.id, student2.id],
          gradeLevel: 8,
          passwordPlain: "Demo123#",
          passwordHash: hashPassword2("Demo123#"),
          createdAt: now
        });
        const { items: existingTT } = await db2.list("schoolhub_timetable", { limit: 100 });
        if (!existingTT.some((t) => t.schoolId === school.id)) {
          await db2.add("schoolhub_timetable", [
            { id: "tt-1", schoolId: school.id, schoolCode: school.code, day: "Monday", startTime: "08:00", endTime: "09:00", subject: "Mathematics", classSection: "Basic 8A", gradeLevel: 8, teacherId: teacher.id, teacherName: teacher.name, room: "Room 102", createdAt: now },
            { id: "tt-2", schoolId: school.id, schoolCode: school.code, day: "Monday", startTime: "09:15", endTime: "10:15", subject: "Computing", classSection: "Basic 8A", gradeLevel: 8, teacherId: teacher.id, teacherName: teacher.name, room: "ICT Lab 1", createdAt: now },
            { id: "tt-3", schoolId: school.id, schoolCode: school.code, day: "Tuesday", startTime: "08:00", endTime: "09:00", subject: "Science", classSection: "Basic 8A", gradeLevel: 8, teacherId: teacher.id, teacherName: teacher.name, room: "Science Lab", createdAt: now },
            { id: "tt-4", schoolId: school.id, schoolCode: school.code, day: "Wednesday", startTime: "10:30", endTime: "11:30", subject: "Mathematics", classSection: "Basic 9A", gradeLevel: 9, teacherId: teacher.id, teacherName: teacher.name, room: "Room 201", createdAt: now }
          ]);
        }
        const { items: existingGrades } = await db2.list("schoolhub_grades", { limit: 100 });
        if (!existingGrades.some((g) => g.schoolId === school.id)) {
          await db2.add("schoolhub_grades", [
            { id: "grd-1", schoolId: school.id, schoolCode: school.code, studentId: student1.id, studentName: student1.name, classSection: "Basic 8A", gradeLevel: 8, subject: "Mathematics", term: "Term 1", academicYear: "2026/2027", ...calcGradeMetrics(34, 51), teacherId: teacher.id, teacherName: teacher.name, comment: "Strong analytical problem solving.", updatedAt: now },
            { id: "grd-2", schoolId: school.id, schoolCode: school.code, studentId: student1.id, studentName: student1.name, classSection: "Basic 8A", gradeLevel: 8, subject: "Computing", term: "Term 1", academicYear: "2026/2027", ...calcGradeMetrics(37, 54), teacherId: teacher.id, teacherName: teacher.name, comment: "Excellent practical coding skills.", updatedAt: now },
            { id: "grd-3", schoolId: school.id, schoolCode: school.code, studentId: student1.id, studentName: student1.name, classSection: "Basic 8A", gradeLevel: 8, subject: "Science", term: "Term 1", academicYear: "2026/2027", ...calcGradeMetrics(29, 44), teacherId: teacher.id, teacherName: teacher.name, comment: "Good lab participation.", updatedAt: now },
            { id: "grd-4", schoolId: school.id, schoolCode: school.code, studentId: student2.id, studentName: student2.name, classSection: "Basic 9A", gradeLevel: 9, subject: "Mathematics", term: "Term 1", academicYear: "2026/2027", ...calcGradeMetrics(36, 52), teacherId: teacher.id, teacherName: teacher.name, comment: "BECE distinction track.", updatedAt: now }
          ]);
        }
        const { items: existingAtt } = await db2.list("schoolhub_attendance", { limit: 100 });
        if (!existingAtt.some((a) => a.schoolId === school.id)) {
          const today = todayIso();
          await db2.add("schoolhub_attendance", [
            { id: "att-1", schoolId: school.id, schoolCode: school.code, date: today, period: "Full Day", studentId: student1.id, studentName: student1.name, classSection: "Basic 8A", gradeLevel: 8, status: "Present", note: "", markedBy: teacher.id, markedByName: teacher.name, createdAt: now },
            { id: "att-2", schoolId: school.id, schoolCode: school.code, date: today, period: "Full Day", studentId: student2.id, studentName: student2.name, classSection: "Basic 9A", gradeLevel: 9, status: "Late", note: "Arrived 10 mins after assembly", markedBy: teacher.id, markedByName: teacher.name, createdAt: now }
          ]);
        }
        const { items: existingFees } = await db2.list("schoolhub_fee_structures", { limit: 100 });
        if (!existingFees.some((f) => f.schoolId === school.id)) {
          await db2.add("schoolhub_fee_structures", [
            { id: "fs-1", schoolId: school.id, schoolCode: school.code, name: "Term 1 Tuition Fee", category: "Tuition", gradeLevel: "All", term: "Term 1", amount: 1200, currency: "GHS", createdAt: now },
            { id: "fs-2", schoolId: school.id, schoolCode: school.code, name: "ICT & Science Lab Levy", category: "Lab", gradeLevel: "All", term: "Term 1", amount: 250, currency: "GHS", createdAt: now },
            { id: "fs-3", schoolId: school.id, schoolCode: school.code, name: "School Bus Transport", category: "Transport", gradeLevel: "All", term: "Term 1", amount: 400, currency: "GHS", createdAt: now }
          ]);
        }
        const { items: existingInv } = await db2.list("schoolhub_invoices", { limit: 100 });
        if (!existingInv.some((i) => i.schoolId === school.id)) {
          await db2.add("schoolhub_invoices", [
            {
              id: "inv-1",
              invoiceNumber: "INV-2026-001",
              schoolId: school.id,
              schoolCode: school.code,
              studentId: student1.id,
              studentName: student1.name,
              classSection: "Basic 8A",
              term: "Term 1",
              academicYear: "2026/2027",
              items: [
                { name: "Term 1 Tuition Fee", category: "Tuition", amount: 1200 },
                { name: "ICT & Science Lab Levy", category: "Lab", amount: 250 }
              ],
              totalAmount: 1450,
              amountPaid: 1e3,
              balance: 450,
              status: "Partial",
              dueDate: "2026-12-20",
              payments: [
                {
                  id: "pay-1",
                  receiptNumber: "RCP-2026-001",
                  amount: 1e3,
                  method: "Mobile Money (MTN MoMo)",
                  reference: "MOMO-884120",
                  paidAt: now - 864e5 * 3,
                  recordedBy: principal.name
                }
              ],
              createdAt: now - 864e5 * 7
            },
            {
              id: "inv-2",
              invoiceNumber: "INV-2026-002",
              schoolId: school.id,
              schoolCode: school.code,
              studentId: student2.id,
              studentName: student2.name,
              classSection: "Basic 9A",
              term: "Term 1",
              academicYear: "2026/2027",
              items: [
                { name: "Term 1 Tuition Fee", category: "Tuition", amount: 1200 },
                { name: "ICT & Science Lab Levy", category: "Lab", amount: 250 }
              ],
              totalAmount: 1450,
              amountPaid: 1450,
              balance: 0,
              status: "Paid",
              dueDate: "2026-12-20",
              payments: [
                {
                  id: "pay-2",
                  receiptNumber: "RCP-2026-002",
                  amount: 1450,
                  method: "Bank Transfer",
                  reference: "GCB-551903",
                  paidAt: now - 864e5 * 2,
                  recordedBy: principal.name
                }
              ],
              createdAt: now - 864e5 * 7
            }
          ]);
        }
        const { items: existingMat } = await db2.list("schoolhub_materials", { limit: 100 });
        if (!existingMat.some((m) => m.schoolId === school.id)) {
          await db2.add("schoolhub_materials", [
            { id: "mat-1", schoolId: school.id, schoolCode: school.code, type: "material", title: "Linear Equations & Algebraic Expressions Notes", subject: "Mathematics", gradeLevel: 8, classSection: "Basic 8A", description: "Step-by-step worked examples for Term 1 midterm prep.", resourceUrl: "https://codecasticgh.com/exams/basic", authorId: teacher.id, authorName: teacher.name, createdAt: now - 864e5 * 2 },
            { id: "mat-2", schoolId: school.id, schoolCode: school.code, type: "assignment", title: "Week 5 Computing Practical: HTML Tables & Forms", subject: "Computing", gradeLevel: 8, classSection: "Basic 8A", description: "Build a simple student timetable page using HTML tables and submit your summary or link below.", dueDate: "2026-12-15", maxScore: 20, authorId: teacher.id, authorName: teacher.name, createdAt: now - 864e5 }
          ]);
        }
        const { items: existingAnn } = await db2.list("schoolhub_announcements", { limit: 100 });
        if (!existingAnn.some((a) => a.schoolId === school.id)) {
          await db2.add("schoolhub_announcements", [
            { id: "ann-1", schoolId: school.id, schoolCode: school.code, title: "End of Term 1 Examinations Schedule", body: "Term 1 examinations begin on December 14, 2026. Students are encouraged to practise daily inside ExamHub.", audience: "All", priority: "High", authorId: principal.id, authorName: principal.name, authorRole: "Principal", createdAt: now - 864e5 },
            { id: "ann-2", schoolId: school.id, schoolCode: school.code, title: "PTA Open Day & Report Card Review", body: "Parents are invited to meet subject teachers on Friday at 2:00 PM in the Main Hall.", audience: "Parents", priority: "Normal", authorId: principal.id, authorName: principal.name, authorRole: "Principal", createdAt: now - 432e5 }
          ]);
        }
        const { items: existingMsg } = await db2.list("schoolhub_messages", { limit: 100 });
        if (!existingMsg.some((m) => m.schoolId === school.id)) {
          await db2.add("schoolhub_messages", [
            { id: "msg-1", schoolId: school.id, schoolCode: school.code, senderId: teacher.id, senderName: teacher.name, senderRole: "teacher", recipientId: parent.id, recipientName: parent.name, recipientRole: "parent", subject: "Kofi\u2019s Mathematics Progress", body: "Good afternoon Mrs. Boateng! Kofi performed very well in this week\u2019s algebra quiz (85%). Keep encouraging him!", read: false, createdAt: now - 36e5 * 4 }
          ]);
        }
        const { items: existingLessons } = await db2.list("schoolhub_lessons", { limit: 100 });
        if (!existingLessons.some((l) => l.schoolId === school.id)) {
          await db2.add("schoolhub_lessons", [
            {
              id: "les-1",
              schoolId: school.id,
              schoolCode: school.code,
              week: "Week 5",
              term: "Term 1",
              academicYear: "2026/2027",
              subject: "Mathematics",
              gradeLevel: 8,
              classSection: "Basic 8A",
              strand: "Algebra",
              subStrand: "Linear Equations & Inequalities",
              indicator: "B8.2.2.1.1 \u2014 Solve linear equations in one variable with rational coefficients",
              topic: "Solving Two-Step Linear Equations",
              duration: "60 mins",
              objectives: "By the end of the lesson, learners will be able to balance and solve two-step linear equations and verify their solutions.",
              tlms: "Whiteboard, equation balance cards, NaCCA Basic 8 Mathematics textbook, worksheets",
              activities: "1. Starter (10m): Mental arithmetic recap.\n2. Main Delivery (30m): Guided balance-method examples on board + pair practice.\n3. Plenary (10m): Exit ticket with 3 equations.",
              assessment: "Class exercise (5 questions) + peer verification.",
              homework: "Complete Exercise 4.2 questions 1\u20138 in workbook.",
              status: "Approved",
              principalRemarks: "Well-structured NaCCA-aligned lesson plan. Approved for delivery.",
              teacherId: teacher.id,
              teacherName: teacher.name,
              createdAt: now - 864e5 * 2,
              updatedAt: now - 864e5
            },
            {
              id: "les-2",
              schoolId: school.id,
              schoolCode: school.code,
              week: "Week 6",
              term: "Term 1",
              academicYear: "2026/2027",
              subject: "Computing",
              gradeLevel: 8,
              classSection: "Basic 8A",
              strand: "Productivity Software",
              subStrand: "Web Technologies & HTML",
              indicator: "B8.3.1.1.2 \u2014 Create structured web pages using HTML tables and forms",
              topic: "Building Class Timetables with HTML Tables",
              duration: "60 mins",
              objectives: "Learners will construct a 5-day school timetable using <table>, <tr>, <th>, and <td> tags.",
              tlms: "ICT Lab computers, projector, sample HTML starter file",
              activities: "1. Recap basic HTML tags (10m).\n2. Live coding demo of table structure (20m).\n3. Hands-on lab building Basic 8A timetable (25m).\n4. Showcase & review (5m).",
              assessment: "Practical inspection of each student\u2019s rendered table in browser.",
              homework: "Add CSS border styling and submit in Academics \u2192 Assignments.",
              status: "Submitted",
              principalRemarks: "",
              teacherId: teacher.id,
              teacherName: teacher.name,
              createdAt: now - 36e5 * 6,
              updatedAt: now - 36e5 * 6
            }
          ]);
        }
        const leftoverDemoSuper = users.find(
          (u) => u.id === "demo-superadmin-1" || String(u.email || "").toLowerCase() === "superadmin@codecasticgh.com"
        );
        if (leftoverDemoSuper) {
          await db2.delete("users", [leftoverDemoSuper.id]);
        }
        const { items: existingSpecial } = await db2.list("schoolhub_special_lessons", { limit: 100 });
        if (existingSpecial.length === 0) {
          await db2.add("schoolhub_special_lessons", [
            {
              id: "sles-1",
              title: "NaCCA Mastery Pack: Linear Equations & Word Problems",
              subject: "Mathematics",
              gradeLevel: 8,
              week: "Week 5",
              term: "Term 1",
              strand: "Algebra",
              subStrand: "Linear Equations",
              indicator: "B8.2.2.1.1",
              summary: "Curated Super Admin lesson guide with worked Ghanaian real-life word problems and differentiation tips.",
              content: "1. Starter (10 mins): Quick warm-up with inverse operations.\n2. Core Concept (20 mins): Translating market & transport scenarios into two-step equations.\n3. Guided Practice (20 mins): Group problem-solving cards.\n4. Exit Check (10 mins): 3-question mini quiz with immediate feedback.",
              attachmentName: "",
              attachmentDataUrl: "",
              uploadedBy: "System Super Admin",
              uploadedById: "system",
              createdAt: now - 864e5 * 2,
              updatedAt: now - 864e5 * 2
            },
            {
              id: "sles-2",
              title: "BECE Computing Lab Guide: HTML5 Tables, Forms & Semantics",
              subject: "Computing",
              gradeLevel: 9,
              week: "Week 6",
              term: "Term 1",
              strand: "Productivity Software",
              subStrand: "Web Technologies",
              indicator: "B9.3.1.1.2",
              summary: "Special exam-focused lesson note for Basic 9 Computing teachers preparing BECE candidates.",
              content: "1. Review semantic tags (<header>, <main>, <table>).\n2. Live demonstration of accessible form inputs.\n3. Common BECE theory questions on HTML attributes.\n4. Lab checklist for marking student pages.",
              attachmentName: "",
              attachmentDataUrl: "",
              uploadedBy: "System Super Admin",
              uploadedById: "system",
              createdAt: now - 864e5,
              updatedAt: now - 864e5
            },
            {
              id: "sles-3",
              title: "WASSCE English Essay Structure & Comprehension Strategies",
              subject: "English",
              gradeLevel: "SHS 1",
              week: "Week 4",
              term: "Term 1",
              strand: "Writing & Composition",
              subStrand: "Formal & Argumentative Essays",
              indicator: "SHS1.1.2.1",
              summary: "Exclusive SHS 1 English teacher pack \u2014 only visible to registered SHS 1 English teachers.",
              content: "1. Thesis statement construction.\n2. Paragraph cohesion and signposting.\n3. WAEC marking scheme breakdown (Content, Organization, Expression, Mechanical Accuracy).",
              attachmentName: "",
              attachmentDataUrl: "",
              uploadedBy: "System Super Admin",
              uploadedById: "system",
              createdAt: now - 432e5,
              updatedAt: now - 432e5
            }
          ]);
        }
        return json2({
          ok: true,
          school,
          demoAccounts: [
            { role: "Principal / School Admin", email: "principal@cma.edu.gh", password: "Demo123#" },
            { role: "Teacher", email: "teacher@cma.edu.gh", password: "Demo123#" },
            { role: "Student", email: "student@cma.edu.gh", password: "Demo123#" },
            { role: "Parent", email: "parent@cma.edu.gh", password: "Demo123#" }
          ]
        });
      }
    ],
    /* ---------------------------------------------------------- */
    /* 1. Dashboard & Analytics (Role-Specific)                   */
    /* ---------------------------------------------------------- */
    "POST /api/schoolhub/dashboard": [
      async (ctx) => {
        const b = ctx.body || {};
        const auth = await requireAuth(b);
        if (auth.err) return auth.err;
        const { user, hubRole } = auth;
        const [
          { items: allUsers },
          { items: schools },
          { items: allAtt },
          { items: allGrades },
          { items: allInvoices },
          { items: allMaterials },
          { items: allAnnouncements },
          { items: allMessages },
          { items: allNotifications },
          { items: allTimetable }
        ] = await Promise.all([
          db2.list("users", { limit: 1e4 }),
          db2.list("schools", { limit: 500 }),
          db2.list("schoolhub_attendance", { limit: 1e4 }),
          db2.list("schoolhub_grades", { limit: 1e4 }),
          db2.list("schoolhub_invoices", { limit: 1e4 }),
          db2.list("schoolhub_materials", { limit: 5e3 }),
          db2.list("schoolhub_announcements", { limit: 1e3 }),
          db2.list("schoolhub_messages", { limit: 5e3 }),
          db2.list("schoolhub_notifications", { limit: 5e3 }),
          db2.list("schoolhub_timetable", { limit: 2e3 })
        ]);
        const school = schools.find(
          (s) => user.schoolId && s.id === user.schoolId || user.schoolCode && String(s.code || "").toUpperCase() === String(user.schoolCode || "").toUpperCase()
        ) || null;
        const schoolUsers = scopeSchoolUsers(allUsers, user);
        const students = schoolUsers.filter((u) => getSchoolHubRole(u) === "student");
        const teachers = schoolUsers.filter((u) => getSchoolHubRole(u) === "teacher");
        const parents = schoolUsers.filter((u) => getSchoolHubRole(u) === "parent");
        const att = filterBySchool(allAtt, user);
        const grades = filterBySchool(allGrades, user);
        const invoices = filterBySchool(allInvoices, user);
        const materials = filterBySchool(allMaterials, user);
        const announcements = filterBySchool(allAnnouncements, user).sort((a, c) => (c.createdAt || 0) - (a.createdAt || 0));
        const timetable = filterBySchool(allTimetable, user);
        const today = todayIso();
        const todayAtt = att.filter((a) => a.date === today);
        const todayPresent = todayAtt.filter((a) => a.status === "Present" || a.status === "Late").length;
        const attendanceRate = todayAtt.length > 0 ? Math.round(todayPresent / todayAtt.length * 100) : 100;
        const totalBilled = invoices.reduce((s, i) => s + (Number(i.totalAmount) || 0), 0);
        const totalCollected = invoices.reduce((s, i) => s + (Number(i.amountPaid) || 0), 0);
        const feeProgress = totalBilled > 0 ? Math.round(totalCollected / totalBilled * 100) : 0;
        const overdueCount = invoices.filter((i) => computeInvoiceStatus(i.totalAmount, i.amountPaid, i.dueDate) === "Overdue").length;
        const unreadMessages = allMessages.filter((m) => m.recipientId === user.id && !m.read).length;
        const myNotifications = allNotifications.filter((n) => n.userId === user.id).sort((a, c) => (c.createdAt || 0) - (a.createdAt || 0));
        const visibleAnnouncements = announcements.filter((a) => {
          const aud = String(a.audience || "All").toLowerCase();
          if (aud === "all" || hubRole === "principal") return true;
          if (hubRole === "teacher" && aud === "teachers") return true;
          if (hubRole === "student" && aud === "students") return true;
          if (hubRole === "parent" && aud === "parents") return true;
          return false;
        });
        let roleData = {};
        if (hubRole === "principal") {
          roleData = {
            totalStudents: students.length,
            totalTeachers: teachers.length,
            totalParents: parents.length,
            attendanceRate,
            todayMarkedCount: todayAtt.length,
            totalBilled,
            totalCollected,
            outstandingBalance: Math.max(0, totalBilled - totalCollected),
            feeProgress,
            overdueCount,
            totalMaterials: materials.length,
            totalGrades: grades.length
          };
        } else if (hubRole === "teacher") {
          const myTimetable = timetable.filter((t) => t.teacherId === user.id || (user.assignedSubjects || []).includes(t.subject));
          const myMaterials = materials.filter((m) => m.authorId === user.id);
          roleData = {
            assignedSubjects: user.assignedSubjects || [],
            assignedLevels: user.assignedLevels || [],
            studentCount: students.length,
            attendanceRate,
            todayMarkedCount: todayAtt.length,
            classesScheduled: myTimetable.length,
            materialsShared: myMaterials.length,
            unreadMessages
          };
        } else if (hubRole === "student") {
          const myAtt = att.filter((a) => a.studentId === user.id);
          const myPresent = myAtt.filter((a) => a.status === "Present" || a.status === "Late").length;
          const myGrades = grades.filter((g) => g.studentId === user.id);
          const avgScore = myGrades.length > 0 ? Math.round(myGrades.reduce((s, g) => s + (Number(g.total) || 0), 0) / myGrades.length) : 0;
          const gpa = myGrades.length > 0 ? Number((myGrades.reduce((s, g) => s + (Number(g.gpa) || 0), 0) / myGrades.length).toFixed(2)) : 0;
          const myAssignments = materials.filter((m) => m.type === "assignment");
          roleData = {
            attendanceRate: myAtt.length > 0 ? Math.round(myPresent / myAtt.length * 100) : 100,
            attendanceDays: myAtt.length,
            avgScore,
            gpa,
            subjectsGraded: myGrades.length,
            assignmentsCount: myAssignments.length,
            materialsCount: materials.filter((m) => m.type !== "assignment").length,
            scheduleCount: timetable.length
          };
        } else if (hubRole === "parent") {
          const childIds = getLinkedStudentIds(user, schoolUsers);
          const children = schoolUsers.filter((u) => childIds.includes(String(u.id)));
          const childSummaries = children.map((child) => {
            const cAtt = att.filter((a) => a.studentId === child.id);
            const cPresent = cAtt.filter((a) => a.status === "Present" || a.status === "Late").length;
            const cGrades = grades.filter((g) => g.studentId === child.id);
            const avg = cGrades.length > 0 ? Math.round(cGrades.reduce((s, g) => s + (Number(g.total) || 0), 0) / cGrades.length) : 0;
            const gpa = cGrades.length > 0 ? Number((cGrades.reduce((s, g) => s + (Number(g.gpa) || 0), 0) / cGrades.length).toFixed(2)) : 0;
            const cInv = invoices.filter((i) => i.studentId === child.id);
            const cBilled = cInv.reduce((s, i) => s + (Number(i.totalAmount) || 0), 0);
            const cPaid = cInv.reduce((s, i) => s + (Number(i.amountPaid) || 0), 0);
            return {
              id: child.id,
              name: child.name,
              studentCode: child.studentCode || "",
              gradeLevel: child.gradeLevel,
              classSection: child.classSection || "",
              attendanceRate: cAtt.length > 0 ? Math.round(cPresent / cAtt.length * 100) : 100,
              avgScore: avg,
              gpa,
              feeBalance: Math.max(0, cBilled - cPaid),
              feeStatus: cBilled === 0 ? "No Invoice" : cPaid >= cBilled ? "Paid" : cPaid > 0 ? "Partial" : "Unpaid"
            };
          });
          roleData = {
            childrenCount: children.length,
            children: childSummaries,
            unreadAlerts: myNotifications.filter((n) => !n.read).length,
            unreadMessages
          };
        }
        return json2({
          ok: true,
          hubRole,
          school,
          metrics: roleData,
          recentAnnouncements: visibleAnnouncements.slice(0, 5),
          notifications: myNotifications.slice(0, 10),
          unreadMessages
        });
      }
    ],
    /* ---------------------------------------------------------- */
    /* 2. School & Academic Year Setup (Principal Write)          */
    /* ---------------------------------------------------------- */
    "POST /api/schoolhub/settings/save": [
      async (ctx) => {
        const b = ctx.body || {};
        const auth = await requireAuth(b, ["principal"]);
        if (auth.err) return auth.err;
        const { user } = auth;
        const { items: schools } = await db2.list("schools", { limit: 500 });
        const school = schools.find((s) => s.id === user.schoolId);
        if (!school) return error3("School record not found.", 404);
        const updated = await db2.update("schools", school.id, {
          ...school,
          name: String(b.name ?? school.name).trim() || school.name,
          category: String(b.category ?? school.category ?? "Basic").trim(),
          academicYear: String(b.academicYear ?? school.academicYear ?? "2026/2027").trim(),
          activeTerm: String(b.activeTerm ?? school.activeTerm ?? "Term 1").trim(),
          motto: String(b.motto ?? school.motto ?? "").trim(),
          phone: String(b.phone ?? school.phone ?? "").trim(),
          address: String(b.address ?? school.address ?? "").trim(),
          region: String(b.region ?? school.region ?? "").trim(),
          district: String(b.district ?? school.district ?? "").trim(),
          town: String(b.town ?? school.town ?? "").trim(),
          updatedAt: Date.now()
        });
        return json2({ ok: true, school: updated });
      }
    ],
    /* ---------------------------------------------------------- */
    /* 3. Student Information System (SIS) & Staff/Parents        */
    /* ---------------------------------------------------------- */
    "POST /api/schoolhub/sis/list": [
      async (ctx) => {
        const b = ctx.body || {};
        const auth = await requireAuth(b);
        if (auth.err) return auth.err;
        const { user, hubRole } = auth;
        const { items: allUsers } = await db2.list("users", { limit: 1e4 });
        const schoolUsers = scopeSchoolUsers(allUsers, user);
        const sanitize = (u) => ({
          ...publicUser2(u),
          phone: u.phone || "",
          dob: u.dob || "",
          address: u.address || "",
          admissionDate: u.admissionDate || "",
          guardianName: u.guardianName || "",
          guardianEmail: u.guardianEmail || "",
          guardianPhone: u.guardianPhone || "",
          medicalNotes: u.medicalNotes || "",
          emergencyContact: u.emergencyContact || "",
          linkedStudentIds: Array.isArray(u.linkedStudentIds) ? u.linkedStudentIds : [],
          classSections: Array.isArray(u.classSections) ? u.classSections : []
        });
        if (hubRole === "student") {
          return json2({
            ok: true,
            students: [sanitize(user)],
            teachers: schoolUsers.filter((u) => getSchoolHubRole(u) === "teacher").map(sanitize),
            parents: []
          });
        }
        if (hubRole === "parent") {
          const childIds = getLinkedStudentIds(user, schoolUsers);
          return json2({
            ok: true,
            students: schoolUsers.filter((u) => childIds.includes(String(u.id))).map(sanitize),
            teachers: schoolUsers.filter((u) => getSchoolHubRole(u) === "teacher").map(sanitize),
            parents: [sanitize(user)]
          });
        }
        return json2({
          ok: true,
          students: schoolUsers.filter((u) => getSchoolHubRole(u) === "student").map(sanitize),
          teachers: schoolUsers.filter((u) => getSchoolHubRole(u) === "teacher").map(sanitize),
          parents: schoolUsers.filter((u) => getSchoolHubRole(u) === "parent").map(sanitize)
        });
      }
    ],
    "POST /api/schoolhub/sis/admit-student": [
      async (ctx) => {
        const b = ctx.body || {};
        const auth = await requireAuth(b, ["principal"]);
        if (auth.err) return auth.err;
        const { user } = auth;
        const name2 = String(b.name || "").trim();
        if (!name2) return error3("Student full name is required", 400);
        const { items: allUsers } = await db2.list("users", { limit: 1e4 });
        const schoolUsers = scopeSchoolUsers(allUsers, user);
        const existingStudentCount = schoolUsers.filter((u) => getSchoolHubRole(u) === "student").length;
        const schoolCode = String(user.schoolCode || "SCH").trim().toUpperCase();
        const studentId = crypto9.randomUUID();
        const studentCode = String(b.studentCode || "").trim() || `${schoolCode}-${String(existingStudentCount + 1).padStart(3, "0")}`;
        const rawEmail = String(b.email || "").trim().toLowerCase();
        const cleanSchool = schoolCode.toLowerCase().replace(/[^a-z0-9]/g, "") || "sch";
        const email = rawEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail) ? rawEmail : `${cleanSchool}.${studentId.slice(0, 6)}@student.codecasticgh.com`;
        const password = String(b.password || "").trim() || "Student2026#";
        const gradeLevel = /^\d+$/.test(String(b.gradeLevel || "8")) ? Number(b.gradeLevel) : String(b.gradeLevel || "SHS 1");
        const now = Date.now();
        const guardianEmail = String(b.guardianEmail || "").trim().toLowerCase();
        const guardianName = String(b.guardianName || "").trim();
        const guardianPhone = String(b.guardianPhone || "").trim();
        const studentRecord = {
          id: studentId,
          name: name2,
          email,
          studentCode,
          role: "student",
          accountType: "student",
          schoolId: user.schoolId || "",
          schoolName: user.schoolName || "",
          schoolCode,
          gradeLevel,
          classSection: String(b.classSection || "").trim() || `Basic ${gradeLevel}A`,
          gender: String(b.gender || "").trim(),
          dob: String(b.dob || "").trim(),
          admissionDate: String(b.admissionDate || todayIso()).trim(),
          guardianName,
          guardianEmail,
          guardianPhone,
          medicalNotes: String(b.medicalNotes || "").trim(),
          emergencyContact: String(b.emergencyContact || "").trim(),
          passwordPlain: password,
          passwordHash: hashPassword2(password),
          createdAt: now
        };
        await db2.add("users", [studentRecord]);
        let linkedParent = null;
        if (guardianEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guardianEmail)) {
          const existingParent = allUsers.find(
            (u) => String(u.email || "").trim().toLowerCase() === guardianEmail
          );
          if (existingParent) {
            const nextIds = Array.from(
              /* @__PURE__ */ new Set([...Array.isArray(existingParent.linkedStudentIds) ? existingParent.linkedStudentIds : [], studentId])
            );
            linkedParent = await db2.update("users", existingParent.id, {
              ...existingParent,
              linkedStudentIds: nextIds
            });
          } else {
            const parentPw = "Parent2026#";
            linkedParent = {
              id: crypto9.randomUUID(),
              name: guardianName || `Parent of ${name2}`,
              email: guardianEmail,
              role: "parent",
              accountType: "parent",
              schoolId: user.schoolId || "",
              schoolName: user.schoolName || "",
              schoolCode,
              phone: guardianPhone,
              linkedStudentIds: [studentId],
              gradeLevel: 8,
              passwordPlain: parentPw,
              passwordHash: hashPassword2(parentPw),
              createdAt: now
            };
            await db2.add("users", [linkedParent]);
          }
        }
        return json2({ ok: true, student: studentRecord, parent: linkedParent ? publicUser2(linkedParent) : null }, 201);
      }
    ],
    "POST /api/schoolhub/sis/update-student": [
      async (ctx) => {
        const b = ctx.body || {};
        const auth = await requireAuth(b, ["principal"]);
        if (auth.err) return auth.err;
        const studentId = String(b.studentId || "").trim();
        if (!studentId) return error3("Student ID is required", 400);
        const { items: allUsers } = await db2.list("users", { limit: 1e4 });
        const target = allUsers.find((u) => u.id === studentId);
        if (!target) return error3("Student not found", 404);
        const updated = await db2.update("users", studentId, {
          ...target,
          name: String(b.name ?? target.name).trim() || target.name,
          classSection: String(b.classSection ?? target.classSection ?? "").trim(),
          gradeLevel: b.gradeLevel !== void 0 ? /^\d+$/.test(String(b.gradeLevel)) ? Number(b.gradeLevel) : String(b.gradeLevel) : target.gradeLevel,
          gender: String(b.gender ?? target.gender ?? "").trim(),
          dob: String(b.dob ?? target.dob ?? "").trim(),
          guardianName: String(b.guardianName ?? target.guardianName ?? "").trim(),
          guardianEmail: String(b.guardianEmail ?? target.guardianEmail ?? "").trim().toLowerCase(),
          guardianPhone: String(b.guardianPhone ?? target.guardianPhone ?? "").trim(),
          medicalNotes: String(b.medicalNotes ?? target.medicalNotes ?? "").trim(),
          emergencyContact: String(b.emergencyContact ?? target.emergencyContact ?? "").trim(),
          updatedAt: Date.now()
        });
        return json2({ ok: true, student: updated });
      }
    ],
    "POST /api/schoolhub/sis/add-staff": [
      async (ctx) => {
        const b = ctx.body || {};
        const auth = await requireAuth(b, ["principal"]);
        if (auth.err) return auth.err;
        const { user } = auth;
        const name2 = String(b.name || "").trim();
        const email = String(b.email || "").trim().toLowerCase();
        if (!name2) return error3("Teacher full name is required", 400);
        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return error3("Valid email is required", 400);
        const { items: allUsers } = await db2.list("users", { limit: 1e4 });
        if (allUsers.some((u) => String(u.email || "").trim().toLowerCase() === email)) {
          return error3("An account with this email already exists", 409);
        }
        const password = String(b.password || "").trim() || "Teacher2026#";
        const schoolCode = String(user.schoolCode || "SCH").trim().toUpperCase();
        const teacherRecord = {
          id: crypto9.randomUUID(),
          name: name2,
          email,
          role: "teacher",
          accountType: "teacher",
          isTeacher: true,
          teacherCode: `${schoolCode}-TCH-${Math.floor(10 + Math.random() * 89)}`,
          schoolId: user.schoolId || "",
          schoolName: user.schoolName || "",
          schoolCode,
          gradeLevel: "TEACHER",
          phone: String(b.phone || "").trim(),
          assignedSubjects: Array.isArray(b.assignedSubjects) ? b.assignedSubjects : [],
          assignedLevels: Array.isArray(b.assignedLevels) ? b.assignedLevels : [],
          classSections: Array.isArray(b.classSections) ? b.classSections : [],
          passwordPlain: password,
          passwordHash: hashPassword2(password),
          createdAt: Date.now()
        };
        await db2.add("users", [teacherRecord]);
        return json2({ ok: true, teacher: publicUser2(teacherRecord) }, 201);
      }
    ],
    "POST /api/schoolhub/sis/add-parent": [
      async (ctx) => {
        const b = ctx.body || {};
        const auth = await requireAuth(b, ["principal"]);
        if (auth.err) return auth.err;
        const { user } = auth;
        const name2 = String(b.name || "").trim();
        const email = String(b.email || "").trim().toLowerCase();
        if (!name2) return error3("Parent full name is required", 400);
        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return error3("Valid email is required", 400);
        const { items: allUsers } = await db2.list("users", { limit: 1e4 });
        if (allUsers.some((u) => String(u.email || "").trim().toLowerCase() === email)) {
          return error3("An account with this email already exists", 409);
        }
        const password = String(b.password || "").trim() || "Parent2026#";
        const linkedStudentIds = Array.isArray(b.linkedStudentIds) ? b.linkedStudentIds.map(String) : [];
        const parentRecord = {
          id: crypto9.randomUUID(),
          name: name2,
          email,
          role: "parent",
          accountType: "parent",
          schoolId: user.schoolId || "",
          schoolName: user.schoolName || "",
          schoolCode: user.schoolCode || "",
          phone: String(b.phone || "").trim(),
          linkedStudentIds,
          gradeLevel: 8,
          passwordPlain: password,
          passwordHash: hashPassword2(password),
          createdAt: Date.now()
        };
        await db2.add("users", [parentRecord]);
        return json2({ ok: true, parent: publicUser2(parentRecord) }, 201);
      }
    ],
    /* ---------------------------------------------------------- */
    /* 4. Attendance Tracking & Automated Parent Notifications    */
    /* ---------------------------------------------------------- */
    "POST /api/schoolhub/attendance/list": [
      async (ctx) => {
        const b = ctx.body || {};
        const auth = await requireAuth(b);
        if (auth.err) return auth.err;
        const { user, hubRole } = auth;
        const { items: allAtt } = await db2.list("schoolhub_attendance", { limit: 1e4 });
        let records = filterBySchool(allAtt, user);
        if (hubRole === "student") {
          records = records.filter((r) => r.studentId === user.id);
        } else if (hubRole === "parent") {
          const { items: allUsers } = await db2.list("users", { limit: 1e4 });
          const childIds = getLinkedStudentIds(user, scopeSchoolUsers(allUsers, user));
          records = records.filter((r) => childIds.includes(String(r.studentId)));
        }
        if (b.date) records = records.filter((r) => r.date === String(b.date));
        if (b.studentId) records = records.filter((r) => r.studentId === String(b.studentId));
        if (b.classSection && b.classSection !== "all") {
          records = records.filter((r) => String(r.classSection || "") === String(b.classSection));
        }
        records.sort((a, c) => String(c.date || "").localeCompare(String(a.date || "")) || (c.createdAt || 0) - (a.createdAt || 0));
        return json2({ ok: true, records });
      }
    ],
    "POST /api/schoolhub/attendance/mark": [
      async (ctx) => {
        const b = ctx.body || {};
        const auth = await requireAuth(b, ["principal", "teacher"]);
        if (auth.err) return auth.err;
        const { user } = auth;
        const date = String(b.date || todayIso()).trim();
        const period = String(b.period || "Full Day").trim();
        const entries = Array.isArray(b.entries) ? b.entries : [];
        if (entries.length === 0) return error3("No attendance entries provided", 400);
        const { items: allAtt } = await db2.list("schoolhub_attendance", { limit: 1e4 });
        const { items: allUsers } = await db2.list("users", { limit: 1e4 });
        const schoolUsers = scopeSchoolUsers(allUsers, user);
        const parents = schoolUsers.filter((u) => getSchoolHubRole(u) === "parent");
        const now = Date.now();
        let savedCount = 0;
        let notificationsSent = 0;
        for (const entry of entries) {
          const studentId = String(entry.studentId || "").trim();
          const status = ["Present", "Absent", "Late", "Excused"].includes(entry.status) ? entry.status : "Present";
          const note = String(entry.note || "").trim();
          const student = schoolUsers.find((u) => u.id === studentId);
          if (!student) continue;
          const existing = allAtt.find(
            (a) => a.studentId === studentId && a.date === date && a.period === period
          );
          const rec = {
            id: existing?.id || crypto9.randomUUID(),
            schoolId: user.schoolId || "",
            schoolCode: user.schoolCode || "",
            date,
            period,
            studentId,
            studentName: student.name,
            classSection: student.classSection || "",
            gradeLevel: student.gradeLevel,
            status,
            note,
            markedBy: user.id,
            markedByName: user.name,
            createdAt: existing?.createdAt || now,
            updatedAt: now
          };
          if (existing) {
            await db2.update("schoolhub_attendance", existing.id, rec);
          } else {
            await db2.add("schoolhub_attendance", [rec]);
          }
          savedCount++;
          if (status === "Absent" || status === "Late") {
            const matchedParents = parents.filter(
              (p) => getLinkedStudentIds(p, schoolUsers).includes(studentId)
            );
            for (const p of matchedParents) {
              await db2.add("schoolhub_notifications", [
                {
                  id: crypto9.randomUUID(),
                  schoolId: user.schoolId || "",
                  schoolCode: user.schoolCode || "",
                  userId: p.id,
                  type: "attendance",
                  title: `Attendance Alert: ${student.name} marked ${status}`,
                  message: `${student.name} (${student.classSection || ""}) was marked ${status} on ${date} (${period}) by ${user.name}.${note ? ` Note: ${note}` : ""}`,
                  read: false,
                  createdAt: now
                }
              ]);
              notificationsSent++;
            }
          }
        }
        return json2({ ok: true, savedCount, notificationsSent });
      }
    ],
    "POST /api/schoolhub/notifications/read": [
      async (ctx) => {
        const b = ctx.body || {};
        const auth = await requireAuth(b);
        if (auth.err) return auth.err;
        const { user } = auth;
        const { items } = await db2.list("schoolhub_notifications", { limit: 5e3 });
        const mine = items.filter((n) => n.userId === user.id && !n.read);
        for (const n of mine) {
          await db2.update("schoolhub_notifications", n.id, { ...n, read: true });
        }
        return json2({ ok: true });
      }
    ],
    /* ---------------------------------------------------------- */
    /* 5. Academics: Timetable, Gradebook, Materials & Assignments*/
    /* ---------------------------------------------------------- */
    "POST /api/schoolhub/timetable/list": [
      async (ctx) => {
        const b = ctx.body || {};
        const auth = await requireAuth(b);
        if (auth.err) return auth.err;
        const { items } = await db2.list("schoolhub_timetable", { limit: 2e3 });
        const list = filterBySchool(items, auth.user);
        return json2({ ok: true, timetable: list });
      }
    ],
    "POST /api/schoolhub/timetable/save": [
      async (ctx) => {
        const b = ctx.body || {};
        const auth = await requireAuth(b, ["principal", "teacher"]);
        if (auth.err) return auth.err;
        const { user } = auth;
        const day = String(b.day || "Monday").trim();
        const startTime = String(b.startTime || "08:00").trim();
        const endTime = String(b.endTime || "09:00").trim();
        const subject = String(b.subject || "").trim();
        const classSection = String(b.classSection || "").trim();
        if (!subject || !classSection) return error3("Subject and class/section are required", 400);
        const rec = {
          id: crypto9.randomUUID(),
          schoolId: user.schoolId || "",
          schoolCode: user.schoolCode || "",
          day,
          startTime,
          endTime,
          subject,
          classSection,
          gradeLevel: b.gradeLevel || 8,
          teacherId: b.teacherId || user.id,
          teacherName: String(b.teacherName || user.name).trim(),
          room: String(b.room || "Classroom").trim(),
          createdAt: Date.now()
        };
        await db2.add("schoolhub_timetable", [rec]);
        return json2({ ok: true, entry: rec }, 201);
      }
    ],
    "POST /api/schoolhub/timetable/delete": [
      async (ctx) => {
        const b = ctx.body || {};
        const auth = await requireAuth(b, ["principal", "teacher"]);
        if (auth.err) return auth.err;
        if (!b.id) return error3("Entry ID is required", 400);
        await db2.delete("schoolhub_timetable", [String(b.id)]);
        return json2({ ok: true });
      }
    ],
    "POST /api/schoolhub/grades/list": [
      async (ctx) => {
        const b = ctx.body || {};
        const auth = await requireAuth(b);
        if (auth.err) return auth.err;
        const { user, hubRole } = auth;
        const { items: allGrades } = await db2.list("schoolhub_grades", { limit: 1e4 });
        let list = filterBySchool(allGrades, user);
        if (hubRole === "student") {
          list = list.filter((g) => g.studentId === user.id);
        } else if (hubRole === "parent") {
          const { items: allUsers } = await db2.list("users", { limit: 1e4 });
          const childIds = getLinkedStudentIds(user, scopeSchoolUsers(allUsers, user));
          list = list.filter((g) => childIds.includes(String(g.studentId)));
        }
        if (b.studentId) list = list.filter((g) => g.studentId === String(b.studentId));
        if (b.term && b.term !== "all") list = list.filter((g) => g.term === String(b.term));
        return json2({ ok: true, grades: list });
      }
    ],
    "POST /api/schoolhub/grades/save": [
      async (ctx) => {
        const b = ctx.body || {};
        const auth = await requireAuth(b, ["principal", "teacher"]);
        if (auth.err) return auth.err;
        const { user } = auth;
        const studentId = String(b.studentId || "").trim();
        const subject = String(b.subject || "").trim();
        const term = String(b.term || "Term 1").trim();
        const academicYear = String(b.academicYear || "2026/2027").trim();
        if (!studentId || !subject) return error3("Student and subject are required", 400);
        const { items: allUsers } = await db2.list("users", { limit: 1e4 });
        const student = allUsers.find((u) => u.id === studentId);
        if (!student) return error3("Student not found", 404);
        const metrics = calcGradeMetrics(Number(b.caScore || 0), Number(b.examScore || 0));
        const { items: allGrades } = await db2.list("schoolhub_grades", { limit: 1e4 });
        const existing = allGrades.find(
          (g) => g.studentId === studentId && g.subject === subject && g.term === term && g.academicYear === academicYear
        );
        const rec = {
          id: existing?.id || crypto9.randomUUID(),
          schoolId: user.schoolId || "",
          schoolCode: user.schoolCode || "",
          studentId,
          studentName: student.name,
          classSection: student.classSection || "",
          gradeLevel: student.gradeLevel,
          subject,
          term,
          academicYear,
          ...metrics,
          teacherId: user.id,
          teacherName: user.name,
          comment: String(b.comment || "").trim(),
          updatedAt: Date.now()
        };
        if (existing) {
          await db2.update("schoolhub_grades", existing.id, rec);
        } else {
          await db2.add("schoolhub_grades", [rec]);
        }
        return json2({ ok: true, grade: rec });
      }
    ],
    "POST /api/schoolhub/materials/list": [
      async (ctx) => {
        const b = ctx.body || {};
        const auth = await requireAuth(b);
        if (auth.err) return auth.err;
        const { items: allMat } = await db2.list("schoolhub_materials", { limit: 5e3 });
        const { items: allSub } = await db2.list("schoolhub_submissions", { limit: 1e4 });
        const materials = filterBySchool(allMat, auth.user).sort((a, c) => (c.createdAt || 0) - (a.createdAt || 0));
        let submissions = filterBySchool(allSub, auth.user);
        if (auth.hubRole === "student") {
          submissions = submissions.filter((s) => s.studentId === auth.user.id);
        }
        return json2({ ok: true, materials, submissions });
      }
    ],
    "POST /api/schoolhub/materials/add": [
      async (ctx) => {
        const b = ctx.body || {};
        const auth = await requireAuth(b, ["principal", "teacher"]);
        if (auth.err) return auth.err;
        const { user } = auth;
        const title = String(b.title || "").trim();
        const subject = String(b.subject || "").trim();
        if (!title || !subject) return error3("Title and subject are required", 400);
        const rec = {
          id: crypto9.randomUUID(),
          schoolId: user.schoolId || "",
          schoolCode: user.schoolCode || "",
          type: b.type === "assignment" ? "assignment" : "material",
          title,
          subject,
          gradeLevel: b.gradeLevel || 8,
          classSection: String(b.classSection || "All Classes").trim(),
          description: String(b.description || "").trim(),
          resourceUrl: String(b.resourceUrl || "").trim(),
          dueDate: String(b.dueDate || "").trim(),
          maxScore: Number(b.maxScore || 20),
          authorId: user.id,
          authorName: user.name,
          createdAt: Date.now()
        };
        await db2.add("schoolhub_materials", [rec]);
        return json2({ ok: true, material: rec }, 201);
      }
    ],
    "POST /api/schoolhub/materials/delete": [
      async (ctx) => {
        const b = ctx.body || {};
        const auth = await requireAuth(b, ["principal", "teacher"]);
        if (auth.err) return auth.err;
        if (!b.id) return error3("ID is required", 400);
        await db2.delete("schoolhub_materials", [String(b.id)]);
        return json2({ ok: true });
      }
    ],
    "POST /api/schoolhub/assignments/submit": [
      async (ctx) => {
        const b = ctx.body || {};
        const auth = await requireAuth(b, ["student"]);
        if (auth.err) return auth.err;
        const { user } = auth;
        const assignmentId = String(b.assignmentId || "").trim();
        const content = String(b.content || "").trim();
        if (!assignmentId || !content) return error3("Assignment ID and submission response are required", 400);
        const rec = {
          id: crypto9.randomUUID(),
          schoolId: user.schoolId || "",
          schoolCode: user.schoolCode || "",
          assignmentId,
          studentId: user.id,
          studentName: user.name,
          classSection: user.classSection || "",
          content,
          attachmentUrl: String(b.attachmentUrl || "").trim(),
          score: null,
          feedback: "",
          submittedAt: Date.now()
        };
        await db2.add("schoolhub_submissions", [rec]);
        return json2({ ok: true, submission: rec }, 201);
      }
    ],
    "POST /api/schoolhub/assignments/grade": [
      async (ctx) => {
        const b = ctx.body || {};
        const auth = await requireAuth(b, ["principal", "teacher"]);
        if (auth.err) return auth.err;
        const submissionId = String(b.submissionId || "").trim();
        const { items } = await db2.list("schoolhub_submissions", { limit: 1e4 });
        const sub = items.find((s) => s.id === submissionId);
        if (!sub) return error3("Submission not found", 404);
        const updated = await db2.update("schoolhub_submissions", submissionId, {
          ...sub,
          score: Number(b.score ?? 0),
          feedback: String(b.feedback || "").trim(),
          gradedBy: auth.user.name,
          gradedAt: Date.now()
        });
        return json2({ ok: true, submission: updated });
      }
    ],
    /* ---------------------------------------------------------- */
    /* 6. Fee & Finance Management (Strict RBAC: No Teachers)     */
    /* ---------------------------------------------------------- */
    "POST /api/schoolhub/fees/overview": [
      async (ctx) => {
        const b = ctx.body || {};
        const auth = await requireAuth(b, ["principal", "parent", "student"]);
        if (auth.err) return auth.err;
        const { user, hubRole } = auth;
        const { items: allStructs } = await db2.list("schoolhub_fee_structures", { limit: 2e3 });
        const { items: allInv } = await db2.list("schoolhub_invoices", { limit: 1e4 });
        const structures = filterBySchool(allStructs, user);
        let invoices = filterBySchool(allInv, user).map((inv) => ({
          ...inv,
          status: computeInvoiceStatus(inv.totalAmount, inv.amountPaid, inv.dueDate),
          balance: Math.max(0, (Number(inv.totalAmount) || 0) - (Number(inv.amountPaid) || 0))
        }));
        if (hubRole === "student") {
          invoices = invoices.filter((i) => i.studentId === user.id);
        } else if (hubRole === "parent") {
          const { items: allUsers } = await db2.list("users", { limit: 1e4 });
          const childIds = getLinkedStudentIds(user, scopeSchoolUsers(allUsers, user));
          invoices = invoices.filter((i) => childIds.includes(String(i.studentId)));
        }
        invoices.sort((a, c) => (c.createdAt || 0) - (a.createdAt || 0));
        const totalBilled = invoices.reduce((s, i) => s + (Number(i.totalAmount) || 0), 0);
        const totalCollected = invoices.reduce((s, i) => s + (Number(i.amountPaid) || 0), 0);
        return json2({
          ok: true,
          structures,
          invoices,
          summary: {
            totalBilled,
            totalCollected,
            outstanding: Math.max(0, totalBilled - totalCollected),
            paidCount: invoices.filter((i) => i.status === "Paid").length,
            partialCount: invoices.filter((i) => i.status === "Partial").length,
            overdueCount: invoices.filter((i) => i.status === "Overdue").length
          }
        });
      }
    ],
    "POST /api/schoolhub/fees/structures/save": [
      async (ctx) => {
        const b = ctx.body || {};
        const auth = await requireAuth(b, ["principal"]);
        if (auth.err) return auth.err;
        const { user } = auth;
        const name2 = String(b.name || "").trim();
        const amount = Number(b.amount || 0);
        if (!name2 || amount <= 0) return error3("Fee item name and valid positive amount are required", 400);
        const rec = {
          id: crypto9.randomUUID(),
          schoolId: user.schoolId || "",
          schoolCode: user.schoolCode || "",
          name: name2,
          category: String(b.category || "Tuition").trim(),
          gradeLevel: String(b.gradeLevel || "All").trim(),
          term: String(b.term || "Term 1").trim(),
          amount,
          currency: "GHS",
          createdAt: Date.now()
        };
        await db2.add("schoolhub_fee_structures", [rec]);
        return json2({ ok: true, structure: rec }, 201);
      }
    ],
    "POST /api/schoolhub/fees/invoices/generate": [
      async (ctx) => {
        const b = ctx.body || {};
        const auth = await requireAuth(b, ["principal"]);
        if (auth.err) return auth.err;
        const { user } = auth;
        const studentId = String(b.studentId || "").trim();
        const term = String(b.term || "Term 1").trim();
        const academicYear = String(b.academicYear || "2026/2027").trim();
        const dueDate = String(b.dueDate || "").trim();
        const items = Array.isArray(b.items) ? b.items : [];
        if (!studentId || items.length === 0) return error3("Select a student and at least one fee item", 400);
        const { items: allUsers } = await db2.list("users", { limit: 1e4 });
        const student = allUsers.find((u) => u.id === studentId);
        if (!student) return error3("Student not found", 404);
        const totalAmount = items.reduce((s, it) => s + (Number(it.amount) || 0), 0);
        const now = Date.now();
        const invoice = {
          id: crypto9.randomUUID(),
          invoiceNumber: `INV-${(/* @__PURE__ */ new Date()).getFullYear()}-${String(Math.floor(100 + Math.random() * 900))}`,
          schoolId: user.schoolId || "",
          schoolCode: user.schoolCode || "",
          studentId,
          studentName: student.name,
          classSection: student.classSection || "",
          term,
          academicYear,
          items,
          totalAmount,
          amountPaid: 0,
          balance: totalAmount,
          status: computeInvoiceStatus(totalAmount, 0, dueDate),
          dueDate,
          payments: [],
          createdAt: now
        };
        await db2.add("schoolhub_invoices", [invoice]);
        return json2({ ok: true, invoice }, 201);
      }
    ],
    "POST /api/schoolhub/fees/payments/record": [
      async (ctx) => {
        const b = ctx.body || {};
        const auth = await requireAuth(b, ["principal"]);
        if (auth.err) return auth.err;
        const { user } = auth;
        const invoiceId = String(b.invoiceId || "").trim();
        const amount = Number(b.amount || 0);
        if (!invoiceId || amount <= 0) return error3("Invoice and valid payment amount are required", 400);
        const { items: allInv } = await db2.list("schoolhub_invoices", { limit: 1e4 });
        const inv = allInv.find((i) => i.id === invoiceId);
        if (!inv) return error3("Invoice not found", 404);
        const payment = {
          id: crypto9.randomUUID(),
          receiptNumber: `RCP-${(/* @__PURE__ */ new Date()).getFullYear()}-${String(Math.floor(1e3 + Math.random() * 9e3))}`,
          amount,
          method: String(b.method || "Cash").trim(),
          reference: String(b.reference || "").trim(),
          paidAt: Date.now(),
          recordedBy: user.name
        };
        const nextPaid = (Number(inv.amountPaid) || 0) + amount;
        const nextBalance = Math.max(0, (Number(inv.totalAmount) || 0) - nextPaid);
        const nextStatus = computeInvoiceStatus(inv.totalAmount, nextPaid, inv.dueDate);
        const updated = await db2.update("schoolhub_invoices", invoiceId, {
          ...inv,
          amountPaid: nextPaid,
          balance: nextBalance,
          status: nextStatus,
          payments: [...Array.isArray(inv.payments) ? inv.payments : [], payment]
        });
        return json2({ ok: true, invoice: updated, receipt: payment });
      }
    ],
    /* ---------------------------------------------------------- */
    /* 7. Communication Hub (Notice Board & Direct Messaging)     */
    /* ---------------------------------------------------------- */
    "POST /api/schoolhub/announcements/list": [
      async (ctx) => {
        const b = ctx.body || {};
        const auth = await requireAuth(b);
        if (auth.err) return auth.err;
        const { user, hubRole } = auth;
        const { items } = await db2.list("schoolhub_announcements", { limit: 1e3 });
        const list = filterBySchool(items, user).filter((a) => {
          const aud = String(a.audience || "All").toLowerCase();
          if (aud === "all" || hubRole === "principal") return true;
          if (hubRole === "teacher" && aud === "teachers") return true;
          if (hubRole === "student" && aud === "students") return true;
          if (hubRole === "parent" && aud === "parents") return true;
          return false;
        }).sort((a, c) => (c.createdAt || 0) - (a.createdAt || 0));
        return json2({ ok: true, announcements: list });
      }
    ],
    "POST /api/schoolhub/announcements/create": [
      async (ctx) => {
        const b = ctx.body || {};
        const auth = await requireAuth(b, ["principal", "teacher"]);
        if (auth.err) return auth.err;
        const { user, hubRole } = auth;
        const title = String(b.title || "").trim();
        const body = String(b.body || "").trim();
        if (!title || !body) return error3("Announcement title and message are required", 400);
        const rec = {
          id: crypto9.randomUUID(),
          schoolId: user.schoolId || "",
          schoolCode: user.schoolCode || "",
          title,
          body,
          audience: String(b.audience || "All").trim(),
          priority: String(b.priority || "Normal").trim(),
          authorId: user.id,
          authorName: user.name,
          authorRole: hubRole === "principal" ? "Principal" : "Teacher",
          createdAt: Date.now()
        };
        await db2.add("schoolhub_announcements", [rec]);
        return json2({ ok: true, announcement: rec }, 201);
      }
    ],
    "POST /api/schoolhub/announcements/delete": [
      async (ctx) => {
        const b = ctx.body || {};
        const auth = await requireAuth(b, ["principal", "teacher"]);
        if (auth.err) return auth.err;
        if (!b.id) return error3("Announcement ID is required", 400);
        await db2.delete("schoolhub_announcements", [String(b.id)]);
        return json2({ ok: true });
      }
    ],
    "POST /api/schoolhub/messages/list": [
      async (ctx) => {
        const b = ctx.body || {};
        const auth = await requireAuth(b, ["principal", "teacher", "parent"]);
        if (auth.err) return auth.err;
        const { user, hubRole } = auth;
        const { items: allMsg } = await db2.list("schoolhub_messages", { limit: 5e3 });
        const { items: allUsers } = await db2.list("users", { limit: 1e4 });
        const schoolUsers = scopeSchoolUsers(allUsers, user);
        const messages = allMsg.filter((m) => m.senderId === user.id || m.recipientId === user.id).sort((a, c) => (c.createdAt || 0) - (a.createdAt || 0));
        for (const m of messages) {
          if (m.recipientId === user.id && !m.read) {
            await db2.update("schoolhub_messages", m.id, { ...m, read: true });
          }
        }
        const contacts = schoolUsers.filter((u) => {
          if (u.id === user.id) return false;
          const r = getSchoolHubRole(u);
          if (hubRole === "principal") return r === "teacher" || r === "parent";
          if (hubRole === "teacher") return r === "parent" || r === "principal";
          if (hubRole === "parent") return r === "teacher" || r === "principal";
          return false;
        }).map((u) => ({
          id: u.id,
          name: u.name,
          email: u.email,
          role: getSchoolHubRole(u)
        }));
        return json2({ ok: true, messages, contacts });
      }
    ],
    "POST /api/schoolhub/messages/send": [
      async (ctx) => {
        const b = ctx.body || {};
        const auth = await requireAuth(b, ["principal", "teacher", "parent"]);
        if (auth.err) return auth.err;
        const { user, hubRole } = auth;
        const recipientId = String(b.recipientId || "").trim();
        const subject = String(b.subject || "School Hub Message").trim();
        const body = String(b.body || "").trim();
        if (!recipientId || !body) return error3("Recipient and message text are required", 400);
        const { items: allUsers } = await db2.list("users", { limit: 1e4 });
        const recipient = allUsers.find((u) => u.id === recipientId);
        if (!recipient) return error3("Recipient not found", 404);
        const rec = {
          id: crypto9.randomUUID(),
          schoolId: user.schoolId || "",
          schoolCode: user.schoolCode || "",
          senderId: user.id,
          senderName: user.name,
          senderRole: hubRole,
          recipientId: recipient.id,
          recipientName: recipient.name,
          recipientRole: getSchoolHubRole(recipient),
          subject,
          body,
          read: false,
          createdAt: Date.now()
        };
        await db2.add("schoolhub_messages", [rec]);
        return json2({ ok: true, message: rec }, 201);
      }
    ],
    /* ---------------------------------------------------------- */
    /* 8. Lesson Hub (Weekly Lesson Plans, Notes & Approvals)     */
    /* ---------------------------------------------------------- */
    "POST /api/schoolhub/lessons/list": [
      async (ctx) => {
        const b = ctx.body || {};
        const auth = await requireAuth(b);
        if (auth.err) return auth.err;
        const { user, hubRole } = auth;
        const { items } = await db2.list("schoolhub_lessons", { limit: 5e3 });
        let list = filterBySchool(items, user);
        if (hubRole === "student") {
          list = list.filter((l) => l.status === "Approved" || l.status === "Published");
        }
        list.sort((a, c) => (c.updatedAt || c.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
        return json2({ ok: true, lessons: list });
      }
    ],
    "POST /api/schoolhub/lessons/save": [
      async (ctx) => {
        const b = ctx.body || {};
        const auth = await requireAuth(b, ["principal", "teacher"]);
        if (auth.err) return auth.err;
        const { user } = auth;
        const topic = String(b.topic || "").trim();
        const subject = String(b.subject || "").trim();
        if (!topic || !subject) return error3("Lesson topic and subject are required", 400);
        const now = Date.now();
        const status = ["Draft", "Submitted", "Approved", "Published"].includes(b.status) ? b.status : "Submitted";
        if (b.id) {
          const { items } = await db2.list("schoolhub_lessons", { limit: 5e3 });
          const existing = items.find((l) => l.id === String(b.id));
          if (!existing) return error3("Lesson plan not found", 404);
          const updated = await db2.update("schoolhub_lessons", existing.id, {
            ...existing,
            week: String(b.week ?? existing.week ?? "Week 1").trim(),
            term: String(b.term ?? existing.term ?? "Term 1").trim(),
            academicYear: String(b.academicYear ?? existing.academicYear ?? "2026/2027").trim(),
            subject,
            gradeLevel: b.gradeLevel ?? existing.gradeLevel ?? 8,
            classSection: String(b.classSection ?? existing.classSection ?? "").trim(),
            strand: String(b.strand ?? existing.strand ?? "").trim(),
            subStrand: String(b.subStrand ?? existing.subStrand ?? "").trim(),
            indicator: String(b.indicator ?? existing.indicator ?? "").trim(),
            topic,
            duration: String(b.duration ?? existing.duration ?? "60 mins").trim(),
            objectives: String(b.objectives ?? existing.objectives ?? "").trim(),
            tlms: String(b.tlms ?? existing.tlms ?? "").trim(),
            activities: String(b.activities ?? existing.activities ?? "").trim(),
            assessment: String(b.assessment ?? existing.assessment ?? "").trim(),
            homework: String(b.homework ?? existing.homework ?? "").trim(),
            status,
            updatedAt: now
          });
          return json2({ ok: true, lesson: updated });
        }
        const rec = {
          id: crypto9.randomUUID(),
          schoolId: user.schoolId || "",
          schoolCode: user.schoolCode || "",
          week: String(b.week || "Week 1").trim(),
          term: String(b.term || "Term 1").trim(),
          academicYear: String(b.academicYear || "2026/2027").trim(),
          subject,
          gradeLevel: b.gradeLevel || 8,
          classSection: String(b.classSection || "Basic 8A").trim(),
          strand: String(b.strand || "").trim(),
          subStrand: String(b.subStrand || "").trim(),
          indicator: String(b.indicator || "").trim(),
          topic,
          duration: String(b.duration || "60 mins").trim(),
          objectives: String(b.objectives || "").trim(),
          tlms: String(b.tlms || "").trim(),
          activities: String(b.activities || "").trim(),
          assessment: String(b.assessment || "").trim(),
          homework: String(b.homework || "").trim(),
          status,
          principalRemarks: "",
          teacherId: user.id,
          teacherName: user.name,
          createdAt: now,
          updatedAt: now
        };
        await db2.add("schoolhub_lessons", [rec]);
        return json2({ ok: true, lesson: rec }, 201);
      }
    ],
    "POST /api/schoolhub/lessons/approve": [
      async (ctx) => {
        const b = ctx.body || {};
        const auth = await requireAuth(b, ["principal"]);
        if (auth.err) return auth.err;
        const id = String(b.id || "").trim();
        if (!id) return error3("Lesson ID is required", 400);
        const { items } = await db2.list("schoolhub_lessons", { limit: 5e3 });
        const existing = items.find((l) => l.id === id);
        if (!existing) return error3("Lesson plan not found", 404);
        const nextStatus = b.status === "Revision Requested" ? "Revision Requested" : "Approved";
        const updated = await db2.update("schoolhub_lessons", id, {
          ...existing,
          status: nextStatus,
          principalRemarks: String(b.principalRemarks || "").trim(),
          approvedBy: auth.user.name,
          updatedAt: Date.now()
        });
        return json2({ ok: true, lesson: updated });
      }
    ],
    "POST /api/schoolhub/lessons/delete": [
      async (ctx) => {
        const b = ctx.body || {};
        const auth = await requireAuth(b, ["principal", "teacher"]);
        if (auth.err) return auth.err;
        if (!b.id) return error3("Lesson ID is required", 400);
        await db2.delete("schoolhub_lessons", [String(b.id)]);
        return json2({ ok: true });
      }
    ],
    /* ---------------------------------------------------------- */
    /* 9. Super Admin Special Lesson Notes (Grade+Subject+Term)   */
    /* ---------------------------------------------------------- */
    "POST /api/schoolhub/special-lessons/list": [
      async (ctx) => {
        const b = ctx.body || {};
        const authKey = b.token || b.passcode;
        const user = await getUserByToken2(authKey);
        const isSuper = await checkSuperAdminAuth(authKey, user);
        if (!isSuper && !user) {
          return error3("Not signed in. Please sign in to access Special Lesson Notes.", 401);
        }
        const hubRole = user ? getSchoolHubRole(user) : "student";
        if (!isSuper && hubRole !== "teacher") {
          return json2({ ok: true, notes: [], isSuperAdmin: false, activeTerm: null });
        }
        const { items } = await db2.list("schoolhub_special_lessons", { limit: 5e3 });
        let notes = [...items];
        let activeTerm = null;
        if (!isSuper && user) {
          activeTerm = await getSchoolActiveTerm(user);
          const teacherSubjects = (Array.isArray(user.assignedSubjects) ? user.assignedSubjects : []).map((s) => String(s || "").trim().toLowerCase()).filter(Boolean);
          const teacherLevels = (Array.isArray(user.assignedLevels) ? user.assignedLevels : []).map((l) => normalizeLevelKey(l)).filter(Boolean);
          notes = notes.filter((n) => {
            const nSubj = String(n.subject || "").trim().toLowerCase();
            const nLvl = normalizeLevelKey(n.gradeLevel);
            const nTerm = normalizeTermKey(n.term);
            return teacherSubjects.includes(nSubj) && teacherLevels.includes(nLvl) && nTerm === activeTerm;
          });
        }
        notes.sort((a, c) => (c.updatedAt || c.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
        const termCounts = { "Term 1": 0, "Term 2": 0, "Term 3": 0 };
        for (const n of notes) {
          const tk = normalizeTermKey(n.term);
          termCounts[tk]++;
        }
        const safeNotes = notes.map((n) => ({
          id: n.id,
          title: n.title,
          subject: n.subject,
          gradeLevel: n.gradeLevel,
          week: n.week || "Week 1",
          term: normalizeTermKey(n.term),
          academicYear: n.academicYear || "2026/2027",
          strand: n.strand || "",
          subStrand: n.subStrand || "",
          indicator: n.indicator || "",
          summary: n.summary || "",
          content: n.content || "",
          attachmentName: n.attachmentName || "",
          fileSize: n.fileSize || 0,
          hasPdf: Boolean(n.attachmentDataUrl),
          uploadedBy: n.uploadedBy || "System Super Admin",
          createdAt: n.createdAt,
          updatedAt: n.updatedAt
        }));
        return json2({
          ok: true,
          notes: safeNotes,
          termCounts,
          activeTerm,
          isSuperAdmin: isSuper,
          assignedSubjects: Array.isArray(user?.assignedSubjects) ? user.assignedSubjects : [],
          assignedLevels: Array.isArray(user?.assignedLevels) ? user.assignedLevels : []
        });
      }
    ],
    "GET /api/schoolhub/special-lessons/view": [
      async (ctx) => {
        const authKey = String(ctx.query?.token || ctx.query?.passcode || "").trim();
        const id = String(ctx.query?.id || "").trim();
        if (!authKey || !id) return error3("Missing auth token or note ID", 400);
        const user = await getUserByToken2(authKey);
        const isSuper = await checkSuperAdminAuth(authKey, user);
        if (!isSuper && !user) return error3("Not signed in", 401);
        const hubRole = user ? getSchoolHubRole(user) : "student";
        if (!isSuper && hubRole !== "teacher") {
          return error3("Access denied", 403);
        }
        const { items } = await db2.list("schoolhub_special_lessons", { limit: 5e3 });
        const note = items.find((n) => n.id === id);
        if (!note || !note.attachmentDataUrl) return error3("PDF material not found", 404);
        if (!isSuper && user) {
          const activeTerm = await getSchoolActiveTerm(user);
          const teacherSubjects = (Array.isArray(user.assignedSubjects) ? user.assignedSubjects : []).map((s) => String(s || "").trim().toLowerCase()).filter(Boolean);
          const teacherLevels = (Array.isArray(user.assignedLevels) ? user.assignedLevels : []).map((l) => normalizeLevelKey(l)).filter(Boolean);
          const nSubj = String(note.subject || "").trim().toLowerCase();
          const nLvl = normalizeLevelKey(note.gradeLevel);
          const nTerm = normalizeTermKey(note.term);
          if (!teacherSubjects.includes(nSubj) || !teacherLevels.includes(nLvl) || nTerm !== activeTerm) {
            return error3("Access denied. This PDF is outside your assigned subject, grade level, or active school term.", 403);
          }
        }
        const dataUrl = String(note.attachmentDataUrl || "");
        const base64Part = dataUrl.includes(",") ? dataUrl.split(",")[1] : dataUrl;
        const pdfBuf = Buffer.from(base64Part, "base64");
        return {
          status: 200,
          body: {},
          rawBuffer: pdfBuf,
          contentType: "application/pdf",
          headers: {
            "Content-Disposition": "inline",
            "Cache-Control": "no-store, no-cache, must-revalidate, private",
            "X-Content-Type-Options": "nosniff"
          }
        };
      }
    ],
    "POST /api/schoolhub/special-lessons/save": [
      async (ctx) => {
        const b = ctx.body || {};
        const authKey = b.token || b.passcode;
        const user = await getUserByToken2(authKey);
        const isSuper = await checkSuperAdminAuth(authKey, user);
        if (!isSuper) {
          return error3("Access denied. Only System Super Admins can upload Special Lesson Notes.", 403);
        }
        const title = String(b.title || "").trim();
        const subject = String(b.subject || "").trim();
        const rawLevel = b.gradeLevel;
        const attachmentName = String(b.attachmentName || "").trim();
        const attachmentDataUrl = String(b.attachmentDataUrl || "").trim();
        if (!title || !subject || rawLevel === void 0 || rawLevel === null || String(rawLevel).trim() === "") {
          return error3("Title, subject, and grade level are required", 400);
        }
        if (!attachmentDataUrl) {
          return error3("Please upload a PDF material file for this Special Lesson Note.", 400);
        }
        if (!attachmentDataUrl.startsWith("data:application/pdf") && !attachmentName.toLowerCase().endsWith(".pdf")) {
          return error3("Only PDF (.pdf) files are allowed for Special Lesson Notes.", 400);
        }
        const gradeLevel = /^\d+$/.test(String(rawLevel).trim()) ? Number(String(rawLevel).trim()) : String(rawLevel).trim();
        const now = Date.now();
        const rec = {
          id: crypto9.randomUUID(),
          title,
          subject,
          gradeLevel,
          week: String(b.week || "Week 1").trim(),
          term: normalizeTermKey(b.term),
          academicYear: String(b.academicYear || "2026/2027").trim(),
          strand: String(b.strand || "").trim(),
          subStrand: String(b.subStrand || "").trim(),
          indicator: String(b.indicator || "").trim(),
          summary: String(b.summary || "").trim(),
          content: String(b.content || "").trim(),
          attachmentName: attachmentName || `${title.replace(/[^a-zA-Z0-9]+/g, "_")}.pdf`,
          attachmentDataUrl,
          fileSize: Number(b.fileSize || 0),
          uploadedBy: user?.name || "System Super Admin",
          uploadedById: user?.id || "superadmin",
          createdAt: now,
          updatedAt: now
        };
        await db2.add("schoolhub_special_lessons", [rec]);
        return json2({ ok: true, note: { ...rec, attachmentDataUrl: void 0, hasPdf: true } }, 201);
      }
    ],
    "POST /api/schoolhub/special-lessons/update": [
      async (ctx) => {
        const b = ctx.body || {};
        const authKey = b.token || b.passcode;
        const user = await getUserByToken2(authKey);
        const isSuper = await checkSuperAdminAuth(authKey, user);
        if (!isSuper) {
          return error3("Access denied. Only System Super Admins can update Special Lesson Notes.", 403);
        }
        const id = String(b.id || "").trim();
        if (!id) return error3("Note ID is required", 400);
        const { items } = await db2.list("schoolhub_special_lessons", { limit: 5e3 });
        const existing = items.find((n) => n.id === id);
        if (!existing) return error3("Special Lesson Note not found", 404);
        const newAttachmentDataUrl = String(b.attachmentDataUrl || "").trim();
        const newAttachmentName = String(b.attachmentName || "").trim();
        if (newAttachmentDataUrl && !newAttachmentDataUrl.startsWith("data:application/pdf") && !newAttachmentName.toLowerCase().endsWith(".pdf")) {
          return error3("Only PDF (.pdf) files are allowed.", 400);
        }
        const rawLevel = b.gradeLevel !== void 0 ? b.gradeLevel : existing.gradeLevel;
        const gradeLevel = /^\d+$/.test(String(rawLevel).trim()) ? Number(String(rawLevel).trim()) : String(rawLevel).trim();
        const updated = await db2.update("schoolhub_special_lessons", id, {
          ...existing,
          title: String(b.title ?? existing.title).trim() || existing.title,
          subject: String(b.subject ?? existing.subject).trim() || existing.subject,
          gradeLevel,
          week: String(b.week ?? existing.week ?? "Week 1").trim(),
          term: normalizeTermKey(b.term ?? existing.term),
          academicYear: String(b.academicYear ?? existing.academicYear ?? "2026/2027").trim(),
          strand: String(b.strand ?? existing.strand ?? "").trim(),
          subStrand: String(b.subStrand ?? existing.subStrand ?? "").trim(),
          indicator: String(b.indicator ?? existing.indicator ?? "").trim(),
          summary: String(b.summary ?? existing.summary ?? "").trim(),
          content: String(b.content ?? existing.content ?? "").trim(),
          attachmentName: newAttachmentDataUrl ? newAttachmentName || existing.attachmentName : existing.attachmentName,
          attachmentDataUrl: newAttachmentDataUrl || existing.attachmentDataUrl,
          fileSize: newAttachmentDataUrl ? Number(b.fileSize || 0) : existing.fileSize || 0,
          updatedAt: Date.now()
        });
        return json2({ ok: true, note: { ...updated, attachmentDataUrl: void 0, hasPdf: Boolean(updated?.attachmentDataUrl) } });
      }
    ],
    "POST /api/schoolhub/special-lessons/delete": [
      async (ctx) => {
        const b = ctx.body || {};
        const authKey = b.token || b.passcode;
        const user = await getUserByToken2(authKey);
        const isSuper = await checkSuperAdminAuth(authKey, user);
        if (!isSuper) {
          return error3("Access denied. Only System Super Admins can delete Special Lesson Notes.", 403);
        }
        if (!b.id) return error3("Note ID is required", 400);
        await db2.delete("schoolhub_special_lessons", [String(b.id)]);
        return json2({ ok: true });
      }
    ]
  };
}

// backend/index.ts
function hashPassword(password) {
  const salt = crypto10.randomBytes(16).toString("hex");
  const derived = crypto10.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}
function verifyPassword(password, stored) {
  const [salt, key] = (stored || "").split(":");
  if (!salt || !key) return false;
  const derivedBuf = crypto10.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(key, "hex");
  if (derivedBuf.length !== keyBuf.length) return false;
  return crypto10.timingSafeEqual(derivedBuf, keyBuf);
}
function verifyUserPassword(password, user) {
  if (!user || typeof user !== "object") return false;
  const raw = String(password ?? "");
  const trimmed = raw.trim();
  const candidates = trimmed && trimmed !== raw ? [raw, trimmed] : [raw];
  for (const cand of candidates) {
    if (user.passwordPlain && String(user.passwordPlain) === cand) return true;
    if (user.passwordHash && verifyPassword(cand, String(user.passwordHash))) return true;
  }
  return false;
}
function authenticateUserByIdentifier(users, identifier, password) {
  const identLower = String(identifier || "").trim().toLowerCase();
  if (!identLower || !password) return null;
  const matched = users.filter((u) => {
    const uEmail = String(u.email || "").trim().toLowerCase();
    const uStudentCode = String(u.studentCode || "").trim().toLowerCase();
    const uTeacherCode = String(u.teacherCode || "").trim().toLowerCase();
    if (uEmail === identLower || uStudentCode && uStudentCode === identLower || uTeacherCode && uTeacherCode === identLower) {
      return verifyUserPassword(password, u);
    }
    return false;
  });
  if (matched.length === 0) return null;
  const rankOf = (u) => {
    const role = String(u.role || "");
    if (isSuperAdminEmail(u.email) || u.adminRole === "superadmin" || role === "superadmin") return 5;
    if (role === "admin" || u.adminRole === "admin") return 4;
    if (isSchoolAdminRecord(u)) return 3;
    if (isTeacherRecord(u)) return 2;
    if (role === "editor" || u.adminRole === "editor") return 2;
    return 1;
  };
  matched.sort((a, b) => {
    const diff = rankOf(b) - rankOf(a);
    if (diff !== 0) return diff;
    return Number(b.updatedAt || b.createdAt || 0) - Number(a.updatedAt || a.createdAt || 0);
  });
  return matched[0];
}
function isSuperAdminEmail(email) {
  return typeof email === "string" && email.trim().toLowerCase() === "anibrikamark@gmail.com";
}
function isTeacherRecord(u) {
  if (!u || typeof u !== "object") return false;
  if (u.role === "teacher") return true;
  if (u.accountType === "teacher") return true;
  if (Boolean(u.isTeacher)) return true;
  if (u.gradeLevel === "TEACHER") return true;
  if (Array.isArray(u.assignedSubjects) && u.assignedSubjects.length > 0) return true;
  if (Array.isArray(u.assignedLevels) && u.assignedLevels.length > 0) return true;
  if (Boolean(u.teacherCode)) return true;
  return false;
}
function isSchoolAdminRecord(u) {
  if (!u || typeof u !== "object") return false;
  return u.role === "school_admin" || u.accountType === "school_admin";
}
function matchesSchool(u, schoolId, schoolCode, schoolName) {
  if (!u || typeof u !== "object") return false;
  const uSchoolId = String(u.schoolId || "");
  const uSchoolCode = String(u.schoolCode || "");
  const uSchoolName = String(u.schoolName || "");
  if (schoolId && uSchoolId && uSchoolId === schoolId) return true;
  if (schoolCode && uSchoolCode && uSchoolCode.toLowerCase() === schoolCode.toLowerCase()) return true;
  if (schoolName && uSchoolName && uSchoolName.toLowerCase() === schoolName.toLowerCase()) return true;
  return false;
}
function isDemoAccount(u) {
  if (!u || typeof u !== "object") return false;
  if (u.isDemo) return true;
  const id = String(u.id || "").trim().toLowerCase();
  const email = String(u.email || "").trim().toLowerCase();
  const schoolId = String(u.schoolId || "").trim().toLowerCase();
  const schoolCode = String(u.schoolCode || "").trim().toUpperCase();
  if (id.startsWith("demo-")) return true;
  if (schoolId === "demo-school-1" || schoolCode === "CMA-2026") return true;
  if (email.endsWith("@cma.edu.gh")) return true;
  return false;
}
function publicUser(u) {
  const em = String(u.email || "").trim().toLowerCase();
  const isSuper = isSuperAdminEmail(em) || u.adminRole === "superadmin" || u.role === "superadmin";
  const adminRole = isSuper ? "superadmin" : u.adminRole || (["admin", "editor"].includes(u.role) ? u.role : null);
  const isTeacher = isTeacherRecord(u);
  const isSchoolAdmin = isSchoolAdminRecord(u);
  const isParent = u.role === "parent" || u.accountType === "parent";
  let role = u.role || (u.accountType === "ges-promo" ? "ges-promo" : "student");
  if (isTeacher) {
    role = "teacher";
  } else if (isSchoolAdmin) {
    role = "school_admin";
  } else if (isParent) {
    role = "parent";
  } else if (isSuper) {
    role = "superadmin";
  } else if (adminRole === "admin") {
    role = "admin";
  } else if (adminRole === "editor") {
    role = "editor";
  }
  const accountType = isTeacher ? "teacher" : isSchoolAdmin ? "school_admin" : isParent ? "parent" : u.accountType === "ges-promo" ? "ges-promo" : "student";
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role,
    adminRole: adminRole || null,
    isSuperAdmin: isSuper,
    isTeacher,
    accountType,
    schoolName: u.schoolName || "",
    schoolCode: u.schoolCode || "",
    studentCode: u.studentCode || "",
    teacherCode: u.teacherCode || "",
    classSection: u.classSection || "",
    schoolId: u.schoolId || "",
    gradeLevel: u.gradeLevel === "ADMIN" || u.gradeLevel === "admin" ? 8 : u.gradeLevel ?? 4,
    assignedSubjects: Array.isArray(u.assignedSubjects) ? u.assignedSubjects : [],
    assignedLevels: Array.isArray(u.assignedLevels) ? u.assignedLevels : [],
    linkedStudentIds: Array.isArray(u.linkedStudentIds) ? u.linkedStudentIds : [],
    region: u.region || "",
    promotionRank: u.promotionRank || "",
    gender: u.gender || "",
    isDemo: isDemoAccount(u)
  };
}
async function getUserByToken(token) {
  if (!token || typeof token !== "string") return null;
  const { items: sessions } = await db.list("sessions", { limit: 1e5 });
  const sess = sessions.find((s) => s.token === token);
  if (!sess) return null;
  const { items: users } = await db.list("users", { limit: 1e5 });
  return users.find((u) => u.id === sess.userId) || null;
}
async function getInboxCode() {
  const { items } = await db.list("settings", { limit: 50 });
  const doc = items.find((i) => i.key === "inbox");
  return doc ? doc.passcode : null;
}
async function isStaff(code) {
  const saved = await getInboxCode();
  return !!saved && typeof code === "string" && code === saved;
}
var SCHOOL_LEVELS = [4, 5, 6, 7, 8, 9];
var SHS_LEVELS = ["SHS 1", "SHS 2", "SHS 3"];
var TRACKS = ["BECE", "WASSCE", "GTLE", "GES-PROMO"];
function normLevel(raw) {
  const s = String(raw ?? "").trim();
  if (!s || s.toLowerCase() === "assignment" || s.startsWith("asgn_")) return null;
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    return SCHOOL_LEVELS.includes(n) ? n : null;
  }
  const basicMatch = s.match(/^(?:basic|grade|class|b|primary|p)\s*(\d+)/i);
  if (basicMatch) {
    const n = Number(basicMatch[1]);
    return SCHOOL_LEVELS.includes(n) ? n : null;
  }
  const shsMatch = s.match(/^(?:shs|form)\s*([1-3])/i);
  if (shsMatch) {
    return `SHS ${shsMatch[1]}`;
  }
  const u = s.toUpperCase();
  if (u === "ADMIN") {
    return 8;
  }
  if (u === "SHS" || u === "SHS 1 - 3" || u === "SHS 1-3") {
    return "SHS 1";
  }
  if (u.includes("GES PROMOTION") || u === "GES-PROMO" || u.includes("PROMOTION")) {
    return "GES-PROMO";
  }
  if (u.includes("WASSCE")) return "WASSCE";
  if (u.includes("BECE")) return "BECE";
  if (u.includes("GTLE")) return "GTLE";
  for (const shs of SHS_LEVELS) {
    if (u.includes(shs)) return shs;
  }
  const digitMatch = s.match(/\b([4-9])\b/);
  if (digitMatch) {
    const n = Number(digitMatch[1]);
    if (SCHOOL_LEVELS.includes(n)) return n;
  }
  return TRACKS.includes(u) ? u : null;
}
var DEFAULT_SUBJECTS = ["Mathematics", "Computing", "Science", "English"];
var SAMPLES = {
  Mathematics: [
    { level: 4, text: "What is 7 \xD7 8?", options: ["54", "56", "58", "64"], correctIndex: 1, explanation: "7 \xD7 8 = 56." },
    { level: 4, text: "Which number is the largest?", options: ["489", "498", "849", "894"], correctIndex: 3, explanation: "894 has the most hundreds and tens." },
    { level: 7, text: "Solve: 3x + 5 = 20", options: ["x = 3", "x = 5", "x = 15", "x = 25"], correctIndex: 1, explanation: "3x = 15, so x = 5." },
    { level: 7, text: "What is 25% of 80?", options: ["15", "20", "25", "40"], correctIndex: 1, explanation: "25% is one quarter; 80 \xF7 4 = 20." }
  ],
  Computing: [
    { level: 4, text: "Which device is used to type letters into a computer?", options: ["Mouse", "Keyboard", "Monitor", "Speaker"], correctIndex: 1, explanation: "A keyboard is the input device for typing." },
    { level: 4, text: "Which of these is an output device?", options: ["Scanner", "Microphone", "Printer", "Keyboard"], correctIndex: 2, explanation: "A printer produces output on paper." },
    { level: 7, text: "What does CPU stand for?", options: ["Central Processing Unit", "Computer Personal Unit", "Central Program Utility", "Control Processing Unit"], correctIndex: 0, explanation: "CPU means Central Processing Unit." },
    { level: 7, text: "Which of these is an example of an operating system?", options: ["Chrome", "Windows", "Excel", "Google"], correctIndex: 1, explanation: "Windows manages the computer hardware and software." }
  ],
  Science: [
    { level: 4, text: "Which organ pumps blood around the body?", options: ["Lungs", "Stomach", "Heart", "Brain"], correctIndex: 2, explanation: "The heart pumps blood." },
    { level: 4, text: "What do plants need to make their food?", options: ["Sunlight", "Sand", "Plastic", "Salt"], correctIndex: 0, explanation: "Plants use sunlight, water and carbon dioxide." },
    { level: 7, text: "What is the chemical symbol for water?", options: ["O2", "CO2", "H2O", "HO"], correctIndex: 2, explanation: "Water is two hydrogen atoms and one oxygen atom." },
    { level: 7, text: "Which planet is closest to the Sun?", options: ["Venus", "Mercury", "Earth", "Mars"], correctIndex: 1, explanation: "Mercury is the closest planet to the Sun." }
  ],
  English: [
    { level: 4, text: "Choose the correct plural of 'child'.", options: ["childs", "childes", "children", "childrens"], correctIndex: 2, explanation: "'Children' is the irregular plural of child." },
    { level: 4, text: "Which word is a noun?", options: ["Quickly", "Table", "Run", "Beautiful"], correctIndex: 1, explanation: "A noun names a thing; table is a thing." },
    { level: 7, text: "Which word is closest in meaning to 'happy'?", options: ["Sad", "Angry", "Joyful", "Tired"], correctIndex: 2, explanation: "Joyful is a synonym of happy." },
    { level: 7, text: "Identify the verb: 'The dog runs fast.'", options: ["dog", "runs", "fast", "The"], correctIndex: 1, explanation: "Runs is the action word." }
  ]
};
async function ensureSeed() {
  const { items } = await db.list("subjects", { limit: 1 });
  if (items.length > 0) return;
  const ids = await db.add(
    "subjects",
    DEFAULT_SUBJECTS.map((name2) => ({ name: name2 }))
  );
  const qs = [];
  DEFAULT_SUBJECTS.forEach((name2, i) => {
    (SAMPLES[name2] || []).forEach((q2) => {
      qs.push({ subjectId: ids[i], ...q2, createdAt: Date.now() });
    });
  });
  if (qs.length > 0) await db.add("questions", qs);
}
var q = (subject, level, text, options, correctIndex, explanation) => ({
  subject,
  level,
  text,
  options,
  correctIndex,
  explanation
});
var TRACK_SAMPLES = [
  q("Mathematics", "BECE", "Simplify: 2/3 + 1/6", ["5/6", "3/9", "1/2", "2/9"], 0, "2/3 = 4/6, and 4/6 + 1/6 = 5/6."),
  q("Mathematics", "BECE", "Solve for x: 2x \u2212 7 = 11", ["x = 2", "x = 9", "x = 18", "x = 4"], 1, "2x = 18, so x = 9."),
  q("Mathematics", "BECE", "What is the area of a rectangle 8 cm long and 5 cm wide?", ["13 cm\xB2", "26 cm\xB2", "40 cm\xB2", "80 cm\xB2"], 2, "Area = length \xD7 width = 8 \xD7 5 = 40 cm\xB2."),
  q("English", "BECE", "Choose the word that is opposite in meaning to 'generous'.", ["Kind", "Selfish", "Rich", "Careful"], 1, "Selfish is the opposite of generous."),
  q("English", "BECE", "Choose the correct sentence.", ["She don't like rice.", "She doesn't like rice.", "She not like rice.", "She doesn't likes rice."], 1, "After 'doesn't' the verb stays in its base form."),
  q("English", "BECE", "What is the plural of 'tooth'?", ["tooths", "teeth", "teeths", "toothes"], 1, "'Teeth' is the irregular plural of tooth."),
  q("Science", "BECE", "Which part of a plant absorbs water from the soil?", ["Leaf", "Stem", "Root", "Flower"], 2, "Roots take in water and minerals from the soil."),
  q("Science", "BECE", "What is the process by which liquid water changes to water vapour?", ["Condensation", "Evaporation", "Freezing", "Melting"], 1, "Evaporation is a liquid changing into a gas."),
  q("Science", "BECE", "Which of these is a good conductor of electricity?", ["Rubber", "Copper", "Wood", "Plastic"], 1, "Metals such as copper conduct electricity well."),
  q("Mathematics", "WASSCE", "If log\u2081\u2080 1000 = x, find x.", ["1", "2", "3", "10"], 2, "10\xB3 = 1000, so x = 3."),
  q("Mathematics", "WASSCE", "Find the gradient of the line y = 3x + 5.", ["5", "3", "1/3", "8"], 1, "In y = mx + c the gradient is m, which is 3."),
  q("English", "WASSCE", "Choose the option that best completes the sentence: Neither the teacher nor the students ___ present.", ["was", "were", "is", "has been"], 1, 'The verb agrees with the nearer subject, "students", so "were" is used.'),
  q("English", "WASSCE", "Which word is closest in meaning to 'diligent'?", ["Lazy", "Hardworking", "Careless", "Proud"], 1, "A diligent person works carefully and hard."),
  q("Science", "WASSCE", "Which of the following is a scalar quantity?", ["Velocity", "Force", "Mass", "Displacement"], 2, "Mass has size only; velocity, force and displacement also have direction."),
  q("Science", "WASSCE", "What is the chemical formula of sodium chloride?", ["NaCl", "Na2Cl", "NaCl2", "NCl"], 0, "One sodium ion combines with one chloride ion: NaCl."),
  q("Professional Studies", "GTLE", "A teacher checks learners\u2019 understanding during a lesson so that she can adjust her teaching. This is called:", ["Summative assessment", "Formative assessment", "Standardised testing", "External examination"], 1, "Formative assessment happens during learning and guides what the teacher does next."),
  q("Professional Studies", "GTLE", "Which of these is a clear learning objective?", ["Pupils will learn about fractions.", "The teacher will explain fractions.", "By the end of the lesson, pupils will add two fractions with the same denominator.", "Fractions will be taught."], 2, "A good objective states what learners will be able to do, and can be checked."),
  q("Professional Studies", "GTLE", "Which action best supports an inclusive classroom?", ["Seat struggling learners at the back", "Use varied activities so all learners can take part", "Teach only to the fastest learners", "Excuse some learners from taking part"], 1, "Varied activities give every learner a way to take part and learn."),
  q("Professional Studies", "GTLE", "A teacher notices that a pupil often comes to school hungry and tired. What is the most professional first step?", ["Punish the pupil", "Ignore it", "Speak with the pupil privately and involve the school\u2019s guidance or welfare support", "Tell the whole class"], 2, "Handle the matter privately, kindly and through the proper school channels."),
  q("Professional Studies", "GTLE", "Keeping accurate records of learners\u2019 attendance and progress mainly helps a teacher to:", ["Avoid planning lessons", "Track progress and support learners who fall behind", "Reduce the number of lessons", "Replace assessment"], 1, "Good records show who needs extra help and whether teaching is working."),
  q("Professional Studies", "GTLE", "A lesson plan should be prepared:", ["After teaching the lesson", "Before teaching the lesson", "Only when inspectors visit", "Only at the end of term"], 1, "Planning ahead keeps the lesson focused on its objectives.")
];
var PROMOTION_RANK_ITEMS = [
  { id: "rank-ad-ii", name: "Assistant Director II (AD II)" },
  { id: "rank-ad-i", name: "Assistant Director I (AD I)" },
  { id: "rank-dd", name: "Deputy Director (DD)" },
  { id: "rank-dir-ii", name: "Director II (Dir II)" },
  { id: "rank-dir-i", name: "Director I (Dir I)" }
];
async function ensureTrackSeed() {
  const { items: settings } = await db.list("settings", { limit: 50 });
  if (settings.some((s) => s.key === "seed-tracks-v1")) return;
  await db.add("settings", [{ key: "seed-tracks-v1" }]);
  const { items: subs } = await db.list("subjects", { limit: 100 });
  const idByName = {};
  subs.forEach((s) => {
    idByName[String(s.name).toLowerCase()] = s.id;
  });
  if (!idByName["professional studies"]) {
    const [pid] = await db.add("subjects", [{ name: "Professional Studies" }]);
    if (pid) idByName["professional studies"] = pid;
  }
  const rows = [];
  TRACK_SAMPLES.forEach((t, i) => {
    const subjectId = t.level === "GES-PROMO" ? "rank-ad-ii" : idByName[t.subject.toLowerCase()];
    if (!subjectId) return;
    rows.push({
      subjectId,
      level: t.level,
      text: t.text,
      options: t.options,
      correctIndex: t.correctIndex,
      explanation: t.explanation,
      createdAt: Date.now() + i
    });
  });
  if (rows.length > 0) await db.add("questions", rows);
}
async function ensureGesPromoRankSeed() {
  const validRankIds = new Set(PROMOTION_RANK_ITEMS.map((r) => r.id));
  const existingQs = await allQuestions();
  for (const eq of existingQs) {
    if (eq.level === "GES-PROMO" && !validRankIds.has(eq.subjectId)) {
      await db.update("questions", eq.id, { subjectId: "rank-ad-ii" });
    }
  }
  const hasDirI = existingQs.some((q2) => q2.level === "GES-PROMO" && q2.subjectId === "rank-dir-i");
  if (!hasDirI) {
    const dirISamples = [
      {
        subjectId: "rank-dir-i",
        level: "GES-PROMO",
        text: "At the Director I level in the Ghana Education Service, strategic educational policy formulation and systemic quality assurance primarily focus on:",
        options: [
          "Managing individual classroom duty rosters for basic schools",
          "Strategic leadership, national education reforms implementation, and systemic multi-agency collaboration",
          "Issuing daily terminal report cards to junior high students",
          "Exclusively conducting inventory audits of classroom chalkboards"
        ],
        correctIndex: 1,
        explanation: "A Director I provides top-tier strategic leadership, coordinates national pre-tertiary education reform implementation, and oversees systemic educational performance.",
        year: "2023",
        category: "Educational Policies & Governance",
        createdAt: Date.now() + 15
      },
      {
        subjectId: "rank-dir-i",
        level: "GES-PROMO",
        text: "Under the Education Regulatory Bodies Act, 2020 (Act 1023), the regulatory oversight of school inspection and teacher licensing is distributed respectively between:",
        options: [
          "NaSIA and NTC",
          "WAEC and NaCCA",
          "NTC and GES Council",
          "NaCCA and TVET Commission"
        ],
        correctIndex: 0,
        explanation: "Under Act 1023, the National Schools Inspectorate Authority (NaSIA) conducts school inspections and evaluations, while the National Teaching Council (NTC) licenses professional teachers.",
        year: "2022",
        category: "Educational Policies & Governance",
        createdAt: Date.now() + 16
      }
    ];
    await db.add("questions", dirISamples);
  }
  const { items: settings } = await db.list("settings", { limit: 50 });
  if (settings.some((s) => s.key === "seed-ges-ranks-v1")) return;
  await db.add("settings", [{ key: "seed-ges-ranks-v1" }]);
  const rankSamples = [
    {
      subjectId: "rank-ad-i",
      level: "GES-PROMO",
      text: "In school supervision, clinical supervision primarily focuses on:",
      options: [
        "Fault-finding during classroom visits",
        "Collaborative improvement of classroom instruction between supervisor and teacher",
        "Transferring teachers to other districts",
        "Writing annual financial audit reports"
      ],
      correctIndex: 1,
      explanation: "Clinical supervision is a developmental, collaborative process aimed at improving teaching practice.",
      createdAt: Date.now() + 10
    },
    {
      subjectId: "rank-dd",
      level: "GES-PROMO",
      text: "Which body in Ghana is responsible for formulating and implementing pre-tertiary education policies under the Ministry of Education?",
      options: [
        "National Teaching Council (NTC)",
        "Ghana Education Service (GES)",
        "West African Examinations Council (WAEC)",
        "National Council for Tertiary Education"
      ],
      correctIndex: 1,
      explanation: "The Ghana Education Service (GES) implements approved national pre-tertiary educational policies and programmes.",
      createdAt: Date.now() + 11
    },
    {
      subjectId: "rank-dir-ii",
      level: "GES-PROMO",
      text: "Strategic educational planning at the directorate level begins with:",
      options: [
        "Disbursing capitation grants without a budget",
        "Conducting a comprehensive situational analysis and needs assessment",
        "Closing down low-performing schools immediately",
        "Suspending all in-service training programmes"
      ],
      correctIndex: 1,
      explanation: "A situational analysis and needs assessment establish baseline data and priorities before setting strategic goals.",
      createdAt: Date.now() + 12
    }
  ];
  await db.add("questions", rankSamples);
  await ensureShsSeed();
}
async function ensureShsSeed() {
  const { items: settings } = await db.list("settings", { limit: 50 });
  if (settings.some((s) => s.key === "seed-shs-v1")) return;
  await db.add("settings", [{ key: "seed-shs-v1" }]);
  const { items: subs } = await db.list("subjects", { limit: 100 });
  const idByName = {};
  subs.forEach((s) => {
    idByName[String(s.name).toLowerCase()] = s.id;
  });
  const shsSamples = [
    q("Mathematics", "SHS 1", "Express 0.0045 in standard form.", ["4.5 \xD7 10\u207B\xB3", "4.5 \xD7 10\u207B\xB2", "45 \xD7 10\u207B\u2074", "4.5 \xD7 10\xB3"], 0, "Moving the decimal point 3 places to the right gives 4.5 \xD7 10\u207B\xB3."),
    q("English", "SHS 1", 'Identify the part of speech of the underlined word: "She spoke very *fluently* at the debate."', ["Adjective", "Adverb", "Preposition", "Conjunction"], 1, '"Fluently" modifies the verb "spoke", so it is an adverb.'),
    q("Science", "SHS 1", "Which subatomic particle carries a negative electric charge?", ["Proton", "Neutron", "Electron", "Nucleus"], 2, "Electrons are negatively charged particles orbiting the nucleus."),
    q("Computing", "SHS 1", "Convert the binary number 1010\u2082 to base 10.", ["8", "10", "12", "14"], 1, "1\xD78 + 0\xD74 + 1\xD72 + 0\xD71 = 10."),
    q("Mathematics", "SHS 2", "Find the 5th term of the geometric progression 2, 6, 18, ...", ["54", "108", "162", "486"], 2, "Here a = 2 and r = 3; T\u2085 = a\xB7r\u2074 = 2 \xD7 81 = 162."),
    q("English", "SHS 2", 'Choose the option that is nearest in meaning to "ephemeral".', ["Permanent", "Short-lived", "Ancient", "Careful"], 1, '"Ephemeral" means lasting for a very short time.'),
    q("Science", "SHS 2", "What is the SI unit of electric current?", ["Volt", "Ohm", "Ampere", "Watt"], 2, "Electric current is measured in Amperes (A)."),
    q("Computing", "SHS 2", "In relational databases, a field that uniquely identifies each record in a table is called a:", ["Foreign key", "Primary key", "Index row", "Secondary query"], 1, "A primary key uniquely identifies each row in a database table."),
    q("Mathematics", "SHS 3", "Differentiate y = 3x\xB2 \u2212 4x + 7 with respect to x.", ["6x \u2212 4", "3x \u2212 4", "6x + 7", "x\xB3 \u2212 2x\xB2"], 0, "dy/dx = 2(3x) \u2212 4 = 6x \u2212 4."),
    q("English", "SHS 3", 'In literature, a comparison between two unlike things using "like" or "as" is a:', ["Metaphor", "Simile", "Personification", "Hyperbole"], 1, 'A simile uses "like" or "as" to make a direct comparison.'),
    q("Science", "SHS 3", "Which organic compound belongs to the alkane homologous series?", ["C\u2082H\u2084", "C\u2082H\u2082", "CH\u2084", "C\u2082H\u2085OH"], 2, "Methane (CH\u2084) follows the alkane general formula C\u2099H\u2082\u2099\u208A\u2082."),
    q("Computing", "SHS 3", "Which protocol is responsible for securely transferring web pages over an encrypted connection?", ["FTP", "HTTP", "HTTPS", "SMTP"], 2, "HTTPS (Hypertext Transfer Protocol Secure) encrypts communication between browser and server.")
  ];
  const rows = [];
  shsSamples.forEach((t, i) => {
    const subjectId = idByName[t.subject.toLowerCase()];
    if (!subjectId) return;
    rows.push({
      subjectId,
      level: t.level,
      text: t.text,
      options: t.options,
      correctIndex: t.correctIndex,
      explanation: t.explanation,
      createdAt: Date.now() + 20 + i
    });
  });
  if (rows.length > 0) await db.add("questions", rows);
}
async function getAdminCode() {
  const { items } = await db.list("settings", { limit: 50 });
  const doc = items.find((i) => i.key === "admin");
  return doc ? doc.passcode : null;
}
async function isSuperAdmin(code) {
  if (!code || typeof code !== "string") return false;
  const saved = await getAdminCode();
  if (saved && code === saved) return true;
  const u = await getUserByToken(code);
  if (!u) return false;
  if (isSuperAdminEmail(u.email)) return true;
  return u.adminRole === "superadmin" || u.role === "superadmin";
}
async function isAdmin(code) {
  if (!code || typeof code !== "string") return false;
  const saved = await getAdminCode();
  if (saved && code === saved) return true;
  const u = await getUserByToken(code);
  if (!u) return false;
  if (isSuperAdminEmail(u.email)) return true;
  return ["admin", "superadmin"].includes(u.adminRole || u.role);
}
async function isEditor(code) {
  if (!code || typeof code !== "string") return false;
  if (await isAdmin(code)) return true;
  const u = await getUserByToken(code);
  if (!u) return false;
  return ["editor", "admin", "superadmin"].includes(u.adminRole || u.role);
}
var DEFAULT_TIMERS = {
  "ges-promotion": 60,
  "basic": 60,
  "bece": 60,
  "shs": 60,
  "wassce": 60,
  "gtle": 60
};
async function getExamTimers() {
  try {
    const { items } = await db.list("settings", { limit: 100 });
    const record = items.find((i) => i.key === "exam_timers");
    if (record && record.timers && typeof record.timers === "object") {
      return { ...DEFAULT_TIMERS, ...record.timers };
    }
  } catch {
  }
  return { ...DEFAULT_TIMERS };
}
async function allQuestions() {
  const { items } = await db.list("questions", { limit: 5e3 });
  return [...items].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}
function resolvePromotionRankId(rawRank) {
  const s = String(rawRank ?? "").trim();
  if (!s) return void 0;
  const norm = s.toUpperCase().replace(/[\s\-()]+/g, "_").replace(/^_+|_+$/g, "");
  if (norm === "AD_II" || norm === "AD2" || norm === "RANK_AD_II" || norm.includes("ASSISTANT_DIRECTOR_II") || norm.endsWith("_AD_II")) {
    return "rank-ad-ii";
  }
  if (norm === "AD_I" || norm === "AD1" || norm === "RANK_AD_I" || norm.includes("ASSISTANT_DIRECTOR_I") || norm.endsWith("_AD_I")) {
    return "rank-ad-i";
  }
  if (norm === "DD" || norm === "RANK_DD" || norm.includes("DEPUTY_DIRECTOR") || norm.endsWith("_DD")) {
    return "rank-dd";
  }
  if (norm === "DIR_II" || norm === "DIR2" || norm === "RANK_DIR_II" || norm.includes("DIRECTOR_II") || norm.endsWith("_DIR_II")) {
    return "rank-dir-ii";
  }
  if (norm === "DIR_I" || norm === "DIR1" || norm === "RANK_DIR_I" || norm.includes("DIRECTOR_I") || norm.endsWith("_DIR_I")) {
    return "rank-dir-i";
  }
  return void 0;
}
function decodeXmlEntities(s) {
  return s.replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)));
}
function resolveCorrectIndex(rawAns, options) {
  if (typeof rawAns === "number" && Number.isInteger(rawAns)) {
    if (rawAns >= 0 && rawAns <= 3) return rawAns;
    if (rawAns >= 1 && rawAns <= 4) return rawAns - 1;
  }
  const s = String(rawAns ?? "").trim();
  if (!s) return -1;
  const letterMatch = s.match(/^(?:option\s*)?\(?([A-Da-d])\)?(?:\s*[:.)-].*)?$/i);
  if (letterMatch) {
    return letterMatch[1].toUpperCase().charCodeAt(0) - 65;
  }
  if (/^[1-4]$/.test(s)) {
    return Number(s) - 1;
  }
  const idx = options.findIndex((o) => o.trim().toLowerCase() === s.toLowerCase());
  return idx;
}
function readZipEntries(buf) {
  const entries = /* @__PURE__ */ new Map();
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 101010256) {
      eocd = i;
      break;
    }
  }
  if (eocd === -1) return entries;
  const totalEntries = buf.readUInt16LE(eocd + 10);
  let pos = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < totalEntries && pos + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(pos) !== 33639248) break;
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    const name2 = buf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
    pos += 46 + nameLen + extraLen + commentLen;
    if (localOffset + 30 > buf.length) continue;
    const lNameLen = buf.readUInt16LE(localOffset + 26);
    const lExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    if (dataStart + compSize > buf.length) continue;
    const slice = buf.subarray(dataStart, dataStart + compSize);
    try {
      if (method === 0) {
        entries.set(name2, slice);
      } else if (method === 8) {
        entries.set(name2, zlib2.inflateRawSync(slice));
      }
    } catch {
    }
  }
  return entries;
}
function parseCsvRows(rawText) {
  const cleaned = rawText.replace(/^\uFEFF/, "");
  const firstLine = cleaned.split(/\r?\n/)[0] || "";
  const delimiter2 = firstLine.includes("	") && !firstLine.includes(",") ? "	" : firstLine.split(";").length > firstLine.split(",").length ? ";" : ",";
  const rows = [];
  let currentRow = [];
  let currentField = "";
  let inQuotes = false;
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentField += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentField += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === delimiter2) {
        currentRow.push(currentField.trim());
        currentField = "";
      } else if (ch === "\r" && next === "\n") {
        currentRow.push(currentField.trim());
        if (currentRow.some((c) => c !== "")) rows.push(currentRow);
        currentRow = [];
        currentField = "";
        i++;
      } else if (ch === "\n" || ch === "\r") {
        currentRow.push(currentField.trim());
        if (currentRow.some((c) => c !== "")) rows.push(currentRow);
        currentRow = [];
        currentField = "";
      } else {
        currentField += ch;
      }
    }
  }
  currentRow.push(currentField.trim());
  if (currentRow.some((c) => c !== "")) rows.push(currentRow);
  return rows;
}
function parseTableRowsToItems(rows) {
  if (rows.length === 0) return [];
  const first = rows[0].map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ""));
  const hasHeader = first.some((h) => h.includes("question") || h === "text" || h === "prompt") && first.some((h) => h.includes("optiona") || h === "a" || h.includes("answer") || h.includes("correct"));
  let qIdx = 0;
  let aIdx = 1;
  let bIdx = 2;
  let cIdx = 3;
  let dIdx = 4;
  let ansIdx = 5;
  let expIdx = 6;
  let lvlIdx = 7;
  let yearIdx = -1;
  let rankIdx = -1;
  let catIdx = -1;
  let passageTypeIdx = -1;
  let passageTitleIdx = -1;
  let passageIdx = -1;
  if (hasHeader) {
    const findCol = (preds, fallback) => {
      for (const pred of preds) {
        const i = first.findIndex(pred);
        if (i !== -1) return i;
      }
      return fallback;
    };
    yearIdx = findCol([(h) => h === "year" || h.includes("examyear")], -1);
    rankIdx = findCol([(h) => h === "rank" || h.includes("promotionrank")], -1);
    catIdx = findCol([(h) => h === "category" || h === "topic" || h === "domain"], -1);
    passageTypeIdx = findCol([(h) => h === "passagetype" || h === "texttype" || h === "literarytype"], -1);
    passageTitleIdx = findCol([(h) => h === "passagetitle" || h === "storytitle" || h === "poemtitle"], -1);
    passageIdx = findCol(
      [(h) => h === "passage" || h === "story" || h === "poem" || h === "readingpassage" || h.includes("passagestorypoem")],
      -1
    );
    qIdx = findCol([(h) => h.includes("question") || h === "text" || h === "prompt"], 0);
    aIdx = findCol([(h) => h === "optiona" || h === "a" || h === "choicea"], 1);
    bIdx = findCol([(h) => h === "optionb" || h === "b" || h === "choiceb"], 2);
    cIdx = findCol([(h) => h === "optionc" || h === "c" || h === "choicec"], 3);
    dIdx = findCol([(h) => h === "optiond" || h === "d" || h === "choiced"], 4);
    ansIdx = findCol([(h) => h.includes("correct") || h.includes("answer") || h === "key"], 5);
    expIdx = findCol([(h) => h.includes("explanation") || h.includes("rationale") || h.includes("note")], 6);
    lvlIdx = findCol([(h) => h.includes("level") || h.includes("grade") || h.includes("section")], -1);
  }
  const startRow = hasHeader ? 1 : 0;
  const out = [];
  let lastPassage = "";
  let lastPassageTitle = "";
  let lastPassageType = "";
  for (let r = startRow; r < rows.length; r++) {
    const row = rows[r];
    const text = String(row[qIdx] || "").trim();
    if (!text) continue;
    if (text.toLowerCase() === "question" && String(row[aIdx] || "").toLowerCase().includes("option")) continue;
    const options = [
      String(row[aIdx] || "").trim(),
      String(row[bIdx] || "").trim(),
      String(row[cIdx] || "").trim(),
      String(row[dIdx] || "").trim()
    ];
    if (options.some((o) => !o)) continue;
    const correctIndex = resolveCorrectIndex(row[ansIdx], options);
    if (correctIndex < 0 || correctIndex > 3) continue;
    const explanation = expIdx >= 0 && expIdx < row.length ? String(row[expIdx] || "").trim() : "";
    const rawLvl = lvlIdx >= 0 && lvlIdx < row.length ? row[lvlIdx] : void 0;
    const year = yearIdx >= 0 && yearIdx < row.length ? String(row[yearIdx] || "").trim() : void 0;
    const category = catIdx >= 0 && catIdx < row.length ? String(row[catIdx] || "").trim() : void 0;
    const rawRank = rankIdx >= 0 && rankIdx < row.length ? String(row[rankIdx] || "").trim() : void 0;
    const resolvedRankId = resolvePromotionRankId(rawRank);
    let passageType = passageTypeIdx >= 0 && passageTypeIdx < row.length ? String(row[passageTypeIdx] || "").trim().toLowerCase() : void 0;
    let passageTitle = passageTitleIdx >= 0 && passageTitleIdx < row.length ? String(row[passageTitleIdx] || "").trim() : void 0;
    let passage = passageIdx >= 0 && passageIdx < row.length ? String(row[passageIdx] || "").trim() : void 0;
    if (passage) {
      lastPassage = passage;
      lastPassageTitle = passageTitle || "";
      lastPassageType = passageType || "passage";
    } else if (lastPassage && (passageTitle && lastPassageTitle && passageTitle.toLowerCase() === lastPassageTitle.toLowerCase() || /\b(the\s+passage|the\s+poem|the\s+story|the\s+extract|above\s+passage|stanza|writer|author|speaker)\b/i.test(text))) {
      passage = lastPassage;
      if (!passageTitle) passageTitle = lastPassageTitle || void 0;
      if (!passageType) passageType = lastPassageType || void 0;
    }
    out.push({
      text,
      options,
      correctIndex,
      explanation,
      level: resolvedRankId ? "GES-PROMO" : rawLvl ? normLevel(rawLvl) : void 0,
      subjectId: resolvedRankId,
      year: year || void 0,
      category: category || void 0,
      rank: rawRank || void 0,
      passageType: passageType || void 0,
      passageTitle: passageTitle || void 0,
      passage: passage || void 0
    });
  }
  return out;
}
function parseWordOrTextBlocks(rawText) {
  if (/<tr[\s>]/i.test(rawText) && /<td[\s>]/i.test(rawText)) {
    const trMatches = rawText.match(/<tr[\s\S]*?<\/tr>/gi) || [];
    const tableRows = [];
    for (const tr of trMatches) {
      const cellMatches = tr.match(/<t[dh][\s\S]*?<\/t[dh]>/gi) || [];
      if (cellMatches.length >= 6) {
        const cells = cellMatches.map(
          (c) => decodeXmlEntities(c.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim())
        );
        tableRows.push(cells);
      }
    }
    const fromTable = parseTableRowsToItems(tableRows);
    if (fromTable.length > 0) return fromTable;
  }
  const plain = decodeXmlEntities(
    rawText.replace(/<\/(p|div|tr|li|h[1-6]|br\s*\/?)>/gi, "\n").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ")
  );
  const lines = plain.split(/\r?\n/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const items = [];
  let curQuestion = "";
  let curOptions = ["", "", "", ""];
  let curAnswerRaw = "";
  let curExplanation = "";
  let curLevel = void 0;
  let curSubjectId = void 0;
  let curYear = "";
  let curCategory = "";
  let curRank = "";
  let curPassageType = "";
  let curPassageTitle = "";
  let curPassage = "";
  let readingPassageBody = false;
  const resetCurrent = () => {
    curQuestion = "";
    curOptions = ["", "", "", ""];
    curAnswerRaw = "";
    curExplanation = "";
    curLevel = void 0;
    curSubjectId = void 0;
    curYear = "";
    curCategory = "";
    curRank = "";
    readingPassageBody = false;
  };
  const flushCurrent = () => {
    readingPassageBody = false;
    if (curQuestion.trim() && curOptions.every((o) => o.trim())) {
      const correctIndex = resolveCorrectIndex(curAnswerRaw, curOptions);
      if (correctIndex >= 0 && correctIndex <= 3) {
        items.push({
          text: curQuestion.trim(),
          options: curOptions.map((o) => o.trim()),
          correctIndex,
          explanation: curExplanation.trim(),
          level: curLevel,
          subjectId: curSubjectId,
          year: curYear.trim() || void 0,
          category: curCategory.trim() || void 0,
          rank: curRank.trim() || void 0,
          passageType: curPassageType.trim() || void 0,
          passageTitle: curPassageTitle.trim() || void 0,
          passage: curPassage.trim() || void 0
        });
      }
    }
    resetCurrent();
  };
  for (const line of lines) {
    if (/^(?:-{3,}|={3,})\s*$/.test(line)) {
      flushCurrent();
      continue;
    }
    if (/^(#|\/\/|examhub bulk question|instructions\s*(for administrators)?\s*:|fill in your questions|format\s*[ab12]:)/i.test(
      line
    ) || /^[1-9]\.\s*(fill in your questions|separate each question|valid ranks\s*:|correct choices\s*:)/i.test(line)) {
      continue;
    }
    const pTypeMatch = line.match(/^(?:passage\s*type|text\s*type|literary\s*type)\s*[:=\-]\s*(.+)$/i);
    if (pTypeMatch) {
      if (curQuestion && curOptions.every((o) => o.trim())) flushCurrent();
      readingPassageBody = false;
      curPassageType = pTypeMatch[1].trim().toLowerCase();
      continue;
    }
    const pTitleMatch = line.match(/^(?:passage\s*title|story\s*title|poem\s*title)\s*[:=\-]\s*(.+)$/i);
    if (pTitleMatch) {
      if (curQuestion && curOptions.every((o) => o.trim())) flushCurrent();
      readingPassageBody = false;
      curPassageTitle = pTitleMatch[1].trim();
      continue;
    }
    const pBodyMatch = line.match(/^(?:reading\s*passage|passage|story|poem)\s*[:=\-]\s*(.*)$/i);
    if (pBodyMatch) {
      if (curQuestion && curOptions.every((o) => o.trim())) flushCurrent();
      const val = pBodyMatch[1].trim();
      if (/^(none|clear)$/i.test(val)) {
        curPassage = "";
        curPassageTitle = "";
        curPassageType = "";
        readingPassageBody = false;
      } else {
        curPassage = val;
        if (!curPassageType && /^(story|poem)/i.test(line)) {
          curPassageType = line.match(/^(story|poem)/i)?.[1].toLowerCase() || "";
        }
        readingPassageBody = true;
      }
      continue;
    }
    const yearMatch = line.match(/^(?:exam\s*)?year\s*[:=\-]\s*(.+)$/i);
    if (yearMatch) {
      if (curQuestion && curOptions.every((o) => o.trim())) flushCurrent();
      curYear = yearMatch[1].trim();
      continue;
    }
    const rankMatch = line.match(/^(?:promotion\s*)?rank\s*[:=\-]\s*(.+)$/i);
    if (rankMatch) {
      if (curQuestion && curOptions.every((o) => o.trim())) flushCurrent();
      curRank = rankMatch[1].trim();
      const resolvedRankId = resolvePromotionRankId(curRank);
      if (resolvedRankId) {
        curSubjectId = resolvedRankId;
        curLevel = "GES-PROMO";
      }
      continue;
    }
    const catMatch = line.match(/^(?:category|topic|domain|subject\s*area)\s*[:=\-]\s*(.+)$/i);
    if (catMatch) {
      if (curQuestion && curOptions.every((o) => o.trim())) flushCurrent();
      curCategory = catMatch[1].trim();
      continue;
    }
    const lvlMatch = line.match(/^(?:level|grade|class|section)\s*[:=\-]\s*(.+)$/i);
    if (lvlMatch) {
      if (curQuestion && curOptions.every((o) => o.trim()) && !curLevel) {
        curLevel = normLevel(lvlMatch[1].trim());
      } else {
        if (curQuestion && curOptions.every((o) => o.trim())) flushCurrent();
        curLevel = normLevel(lvlMatch[1].trim());
      }
      continue;
    }
    const optMatch = line.match(/^(\*)?(?:option\s*)?\(?([A-Da-d])\)?\s*[:.)\-]\s*(.+)$/i);
    if (optMatch && curQuestion) {
      const starred = !!optMatch[1];
      const idx = optMatch[2].toUpperCase().charCodeAt(0) - 65;
      curOptions[idx] = optMatch[3].trim();
      if (starred && !curAnswerRaw) curAnswerRaw = optMatch[2].toUpperCase();
      continue;
    }
    const ansMatch = line.match(/^(?:correct\s*answer|correct\s*choice|answer|correct|ans|key)\s*[:=\-]\s*(.+)$/i);
    if (ansMatch && curQuestion) {
      curAnswerRaw = ansMatch[1].trim();
      continue;
    }
    const expMatch = line.match(/^(?:explanation|rationale|note)\s*[:=\-]\s*(.*)$/i);
    if (expMatch && curQuestion) {
      curExplanation = expMatch[1].trim();
      continue;
    }
    const qPrefixMatch = line.match(/^(?:question\s*\d*|q\d+|\d+)\s*[:.)\-]\s*(.+)$/i);
    if (qPrefixMatch) {
      if (curQuestion) flushCurrent();
      readingPassageBody = false;
      curQuestion = qPrefixMatch[1].trim();
      continue;
    }
    if (readingPassageBody && !curQuestion) {
      curPassage = curPassage ? `${curPassage}
${line}` : line;
      continue;
    }
  }
  flushCurrent();
  return items;
}
function parseDocxBuffer(buf) {
  const entries = readZipEntries(buf);
  const docXml = entries.get("word/document.xml")?.toString("utf8") || "";
  if (!docXml) return [];
  const trMatches = docXml.match(/<w:tr[\s>][\s\S]*?<\/w:tr>/g) || [];
  if (trMatches.length > 0) {
    const rows = [];
    for (const tr of trMatches) {
      const tcMatches = tr.match(/<w:tc[\s>][\s\S]*?<\/w:tc>/g) || [];
      if (tcMatches.length >= 6) {
        const cells = tcMatches.map((tc) => {
          const texts = (tc.match(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g) || []).map(
            (t) => decodeXmlEntities(t.replace(/<[^>]+>/g, ""))
          );
          return texts.join("").trim();
        });
        rows.push(cells);
      }
    }
    const fromTable = parseTableRowsToItems(rows);
    if (fromTable.length > 0) return fromTable;
  }
  const pMatches = docXml.match(/<w:p[\s>][\s\S]*?<\/w:p>/g) || [];
  const lines = pMatches.map((p) => {
    const texts = (p.match(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g) || []).map(
      (t) => decodeXmlEntities(t.replace(/<[^>]+>/g, ""))
    );
    return texts.join("").trim();
  });
  return parseWordOrTextBlocks(lines.join("\n"));
}
function parseXlsxBuffer(buf) {
  const entries = readZipEntries(buf);
  const sharedXml = entries.get("xl/sharedStrings.xml")?.toString("utf8") || "";
  const sharedStrings = [];
  if (sharedXml) {
    const siMatches = sharedXml.match(/<si[\s>][\s\S]*?<\/si>/g) || [];
    for (const si of siMatches) {
      const tMatches = (si.match(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g) || []).map(
        (t) => decodeXmlEntities(t.replace(/<[^>]+>/g, ""))
      );
      sharedStrings.push(tMatches.join(""));
    }
  }
  const sheetXml = entries.get("xl/worksheets/sheet1.xml")?.toString("utf8") || Array.from(entries.entries()).find(([k]) => k.startsWith("xl/worksheets/sheet") && k.endsWith(".xml"))?.[1]?.toString("utf8") || "";
  if (!sheetXml) return [];
  const rowMatches = sheetXml.match(/<row[\s>][\s\S]*?<\/row>/g) || [];
  const rows = [];
  for (const rowXml of rowMatches) {
    const cMatches = rowXml.match(/<c[\s>][\s\S]*?<\/c>/g) || [];
    const rowCells = [];
    for (const cXml of cMatches) {
      const refMatch = cXml.match(/\br="([A-Z]+)\d+"/);
      const typeMatch = cXml.match(/\bt="([^"]+)"/);
      let colIdx = rowCells.length;
      if (refMatch) {
        const letters = refMatch[1];
        colIdx = 0;
        for (let i = 0; i < letters.length; i++) {
          colIdx = colIdx * 26 + (letters.charCodeAt(i) - 64);
        }
        colIdx -= 1;
      }
      const cellType = typeMatch ? typeMatch[1] : "";
      let val = "";
      if (cellType === "inlineStr") {
        const tMatches = (cXml.match(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g) || []).map(
          (t) => decodeXmlEntities(t.replace(/<[^>]+>/g, ""))
        );
        val = tMatches.join("");
      } else {
        const vMatch = cXml.match(/<v>([\s\S]*?)<\/v>/);
        if (vMatch) {
          const rawV = decodeXmlEntities(vMatch[1]);
          if (cellType === "s") {
            val = sharedStrings[Number(rawV)] ?? "";
          } else {
            val = rawV;
          }
        }
      }
      while (rowCells.length <= colIdx) rowCells.push("");
      rowCells[colIdx] = val.trim();
    }
    if (rowCells.some((c) => c !== "")) rows.push(rowCells);
  }
  return parseTableRowsToItems(rows);
}
function normalizeJsonItems(rawList) {
  const out = [];
  for (const item of rawList) {
    if (!item || typeof item !== "object") continue;
    const obj = item;
    const text = String(obj.question ?? obj.Question ?? obj.text ?? "").trim();
    if (!text) continue;
    const options = Array.isArray(obj.options ?? obj.Options) ? (obj.options ?? obj.Options).slice(0, 4).map((o) => String(o ?? "").trim()) : [
      String(obj.optionA ?? obj.a ?? obj.A ?? "").trim(),
      String(obj.optionB ?? obj.b ?? obj.B ?? "").trim(),
      String(obj.optionC ?? obj.c ?? obj.C ?? "").trim(),
      String(obj.optionD ?? obj.d ?? obj.D ?? "").trim()
    ];
    if (options.length !== 4 || options.some((o) => !o)) continue;
    const rawAns = obj.correctIndex ?? obj.correctAnswer ?? obj.answer ?? obj.correct ?? obj.Correct;
    const correctIndex = resolveCorrectIndex(rawAns, options);
    if (correctIndex < 0 || correctIndex > 3) continue;
    const explanation = String(obj.explanation ?? obj.Explanation ?? "").trim();
    const year = String(obj.year ?? obj.Year ?? "").trim();
    const category = String(obj.category ?? obj.Category ?? "").trim();
    const rawRank = obj.rank ?? obj.Rank ?? obj.promotionRank;
    const resolvedRankId = resolvePromotionRankId(rawRank);
    const level = resolvedRankId ? "GES-PROMO" : obj.level !== void 0 ? normLevel(obj.level) : obj.Level !== void 0 ? normLevel(obj.Level) : void 0;
    const subjectId = resolvedRankId ? resolvedRankId : obj.subjectId ? String(obj.subjectId).trim() : void 0;
    out.push({
      text,
      options,
      correctIndex,
      explanation,
      level,
      subjectId,
      year: year || void 0,
      category: category || void 0,
      rank: rawRank ? String(rawRank).trim() : void 0,
      passage: String(obj.passage ?? obj.Passage ?? "").trim() || void 0,
      passageTitle: String(obj.passageTitle ?? obj.PassageTitle ?? "").trim() || void 0,
      passageType: String(obj.passageType ?? obj.PassageType ?? "").trim().toLowerCase() || void 0
    });
  }
  return out;
}
function parseBulkQuestionsPayload(body) {
  if (Array.isArray(body?.questions)) {
    return normalizeJsonItems(body.questions);
  }
  const fileName = String(body?.fileName || "").toLowerCase();
  const fileBase64 = String(body?.fileBase64 || "");
  if (!fileBase64) return [];
  const buf = Buffer.from(fileBase64, "base64");
  const isZip = buf.length >= 4 && buf.readUInt32LE(0) === 67324752;
  if (fileName.endsWith(".xlsx") || isZip && fileName.includes("xls")) {
    return parseXlsxBuffer(buf);
  }
  if (fileName.endsWith(".docx") || isZip) {
    const docxItems = parseDocxBuffer(buf);
    if (docxItems.length > 0) return docxItems;
    return parseXlsxBuffer(buf);
  }
  const text = buf.toString("utf8");
  if (fileName.endsWith(".json")) {
    try {
      const parsed = JSON.parse(text.replace(/^\uFEFF/, ""));
      const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.questions) ? parsed.questions : [];
      return normalizeJsonItems(arr);
    } catch {
      return [];
    }
  }
  if (fileName.endsWith(".csv") || fileName.endsWith(".tsv")) {
    return parseTableRowsToItems(parseCsvRows(text));
  }
  if (fileName.endsWith(".doc") || fileName.endsWith(".txt")) {
    const wordItems2 = parseWordOrTextBlocks(text);
    if (wordItems2.length > 0) return wordItems2;
    return parseTableRowsToItems(parseCsvRows(text));
  }
  try {
    const parsed = JSON.parse(text.replace(/^\uFEFF/, ""));
    const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.questions) ? parsed.questions : [];
    if (arr.length > 0) return normalizeJsonItems(arr);
  } catch {
  }
  const wordItems = parseWordOrTextBlocks(text);
  if (wordItems.length > 0) return wordItems;
  return parseTableRowsToItems(parseCsvRows(text));
}
function resolveSubjectContextNode(subjectList, subjectId, subjectName, level, text, explanation) {
  const subj = String(subjectName || "").trim();
  if (subj && !/^(General Studies|General)$/i.test(subj)) return subj;
  if (subjectId && Array.isArray(subjectList)) {
    const found = subjectList.find((s) => String(s.id) === String(subjectId));
    if (found?.name) return String(found.name).trim();
  }
  if (String(level).toUpperCase() === "GES-PROMO") {
    return "GES Educational Administration & School Management";
  }
  const ctx = `${text} ${explanation}`.toLowerCase();
  if (/aquatic|pond|habitat|fish|water|organism|plant|cell|tissue|photosynthesis|respiration|science|biology|chemistry|acid|base|physics|force|energy|magnet/i.test(ctx)) {
    return "Integrated Science";
  }
  if (/comput|ict|hardware|software|cpu|memory|network|internet|ram|rom|operating system|program|digital|cyber/i.test(ctx)) {
    return "Computing";
  }
  if (/fraction|algebra|equation|triangle|angle|polygon|ratio|percentage|probability|arithmetic|geometry/i.test(ctx)) {
    return "Mathematics";
  }
  if (/constitution|governance|parliament|culture|festival|heritage|chieftaincy|democracy|civic|environment/i.test(ctx)) {
    return "Social Studies";
  }
  if (/grammar|noun|verb|tense|adverb|preposition|clause|phrase|idiom|metaphor|sentence|concord/i.test(ctx)) {
    return "English Language";
  }
  return subj || "Integrated Science";
}
function generateContextualDistractorNode(subjectName, level, text, explanation, existingOptions = []) {
  const ctx = `${subjectName} ${level} ${text} ${explanation}`.toLowerCase();
  const existingLower = existingOptions.map((o) => o.trim().toLowerCase());
  let candidates = [];
  if (/aquatic|pond|habitat|fish|water|ecosystem|lake|river|marine|species|organism|adaptation|predator|prey|food chain|food web|dehydration|stability/i.test(ctx)) {
    candidates = [
      "Aquatic organisms dehydrate quickly due to high rates of evaporative water loss",
      "Dissolved oxygen levels drop sharply as ambient water volume decreases",
      "Organisms experience rapid temperature fluctuations compared to stable water environments",
      "Evaporative concentration of mineral salts exceeds the physiological tolerance of species",
      "Aquatic plants lose physical buoyancy and collapse without hydrostatic support",
      "Organisms burrow into moist sub-surface mud to prevent lethal desiccation",
      "Predatory pressure intensifies as shrinking water volume concentrates remaining species",
      "Decomposition rates decline as aerobic aquatic bacteria run out of dissolved oxygen"
    ];
  } else if (/cell|tissue|organ|mitochondri|nucleus|membrane|chloroplast|photosynthesis|respiration|enzyme|digest|blood|circulat/i.test(ctx)) {
    candidates = [
      "The selectively permeable membrane regulates ion movement across the boundary",
      "Mitochondria generate adenosine triphosphate (ATP) via aerobic cellular respiration",
      "Cytoplasm provides the aqueous medium necessary for enzyme-catalyzed reactions",
      "The cell nucleus preserves, regulates, and transcribes genetic information",
      "Ribosomes translate messenger RNA into structured polypeptide sequences",
      "Chloroplasts capture solar photons to synthesize simple hexose carbohydrates"
    ];
  } else if (/acid|base|neutral|ph|salt|element|compound|mixture|atom|electron|bond|chemical|react|solut/i.test(ctx)) {
    candidates = [
      "Neutral aqueous solutions maintain a pH value of exactly 7.0 at 25 degrees Celsius",
      "Bases react with acids in neutralization reactions to yield a neutral salt and water",
      "Valence electrons are shared between adjacent non-metal atoms in covalent bonds",
      "Oxidation involves the loss of electrons or an increase in atomic oxidation state",
      "Solute solubility decreases progressively as temperature drops in saturated solutions",
      "Indicators undergo reversible molecular shifts in response to hydrogen ion concentration"
    ];
  } else if (/force|energy|motion|speed|gravity|friction|heat|temperature|convect|conduct|electric|circuit|magnet|refract|reflect|wave/i.test(ctx)) {
    candidates = [
      "Kinetic energy increases proportionally with the square of the body's velocity",
      "Gravitational potential energy depends directly on mass, acceleration of gravity, and vertical height",
      "Convection currents transfer thermal energy through density differentials in fluids",
      "Electrical resistance opposes the flow of electric charge through the conductive medium",
      "Light rays bend toward the normal when entering an optically denser medium",
      "Magnetic field lines emerge from the north pole and curve into the south pole"
    ];
  } else if (/computer|comput|hardware|cpu|processor|circuit|memory|ram|rom|storage|register|cache|bus|generation|transistor|microprocessor/i.test(ctx)) {
    candidates = [
      "Internal registers provide ultra-fast temporary storage inside the central processor",
      "Cache memory bridges the processing speed disparity between the CPU and system RAM",
      "Read-Only Memory (ROM) retains non-volatile boot sequence instructions permanently",
      "The control unit orchestrates instruction decoding and synchronous data bus traffic",
      "Solid-state drives employ flash memory cells for fast non-volatile secondary storage",
      "The arithmetic logic unit executes all fundamental binary operations and comparisons"
    ];
  } else if (/software|network|internet|web|protocol|ip|dns|operating system|program|malware|firewall|virus|cyber/i.test(ctx)) {
    candidates = [
      "System software manages computer hardware and provides platform services for apps",
      "Utility software handles data compression, disk defragmentation, and system diagnostics",
      "Network protocols establish standardized rules for packet formatting and data routing",
      "Device drivers translate high-level operating system requests into hardware instructions",
      "Encryption algorithms protect sensitive data payloads during network transmission",
      "The Domain Name System (DNS) resolves human-readable domain names into numeric IP addresses"
    ];
  } else if (/math|arithmetic|fraction|algebra|equation|triangle|angle|polygon|circle|radius|ratio|percent|probability|mean|median/i.test(ctx)) {
    candidates = [
      "The interior angles of any planar triangle sum to exactly 180 degrees",
      "The value varies inversely proportional to the square of the corresponding parameter",
      "The prime factorization contains exclusively odd prime numbers",
      "The constant rate of change maintains linearity across the entire coordinate plane",
      "The reciprocal transformation reverses the numerator and denominator values",
      "The cumulative probability of all mutually exclusive outcomes equals 1"
    ];
  } else if (/social|citizen|governance|constitution|parliament|culture|festival|heritage|chieftaincy|democracy|ghana|environment|resource/i.test(ctx)) {
    candidates = [
      "Fostering civic participation and responsible community development initiatives",
      "Preserving cultural heritage through traditional festivals and customary institutions",
      "Enforcing constitutional checks and balances among the three arms of government",
      "Promoting sustainable resource management and environmental conservation practices",
      "Upholding the rule of law and protecting fundamental human rights for all citizens"
    ];
  } else if (/english|grammar|noun|verb|tense|adverb|preposition|clause|phrase|idiom|metaphor|simile|concord|voice/i.test(ctx)) {
    candidates = [
      "A subordinate clause functioning as an adverbial modifier of condition",
      "Passive voice construction emphasizing the action rather than the doer",
      "Figurative metaphor expressing an implicit comparison between two entities",
      "Subject-verb agreement requiring plural concord with compound subjects",
      "An idiomatic expression conveying caution in decision-making"
    ];
  } else if (String(level).toUpperCase() === "GES-PROMO" || /ges|promo|deputy director|assistant director|principal superintendent|headteacher|supervision|nacca|ntc|nasia|act 1023|code of conduct|cssps/i.test(ctx)) {
    candidates = [
      "School Management Committee (SMC) overseeing community partnership and school property",
      "Ghana Education Service Council (GESC) formulating pre-tertiary policies under Act 1023",
      "National Council for Curriculum and Assessment (NaCCA) developing standard-based frameworks",
      "National Teaching Council (NTC) regulating teacher licensing and continuous professional development",
      "Parent-Teacher Association (PTA) mobilizing welfare support and community participation",
      "National Schools Inspectorate Authority (NaSIA) enforcing institutional quality standards"
    ];
  } else {
    candidates = [
      "Functional component providing structural stability and operational balance",
      "Standardized benchmark evaluated according to national curriculum guidelines",
      "Systemic process maintaining equilibrium within the defined parameters",
      "Primary mechanism governing the observed change in condition",
      "Complementary element contributing to overall system performance"
    ];
  }
  for (const cand of candidates) {
    if (!existingLower.includes(cand.trim().toLowerCase())) {
      return cand;
    }
  }
  return candidates[0] || "Curriculum-aligned alternative distractor";
}
function generateCandidateTutorExplanationNode(subjectName, level, text, options, correctIndex, studentChosen, explanation, _studentQuestion) {
  const letters = ["A", "B", "C", "D"];
  const correctLetter = letters[correctIndex] || "A";
  const correctText = options[correctIndex] || "";
  const studentChosenLetter = studentChosen !== null && letters[studentChosen] ? letters[studentChosen] : null;
  const studentChosenText = studentChosen !== null && options[studentChosen] ? options[studentChosen] : null;
  let out = "Akwaaba, scholar! Here is your comprehensive Ghanaian curriculum exam breakdown for this question:\n\n";
  out += `### \u{1F3AF} Correct Answer: Option ${correctLetter} \u2014 "${correctText}"

`;
  out += `### \u{1F52C} In-Depth Academic Explanation
`;
  if (explanation) {
    out += `${explanation}

`;
  } else {
    out += `In the Ghanaian ${subjectName} syllabus (${level}), this question assesses your conceptual understanding of foundational curriculum principles. Option ${correctLetter} provides the accurate, syllabus-defined fact that satisfies all criteria established by examiners.

`;
  }
  out += `### \u{1F50D} Systematic Option-by-Option Analysis
`;
  for (let i = 0; i < options.length; i++) {
    const letStr = letters[i] || String.fromCharCode(65 + i);
    const optText = String(options[i] || "").trim();
    if (i === correctIndex) {
      out += `\u2022 **Option ${letStr} ("${optText}") \u2014 [CORRECT ANSWER]:**
  This is the precise, syllabus-aligned statement. It accurately captures the principle tested and directly answers the question prompt.

`;
    } else {
      out += `\u2022 **Option ${letStr} ("${optText}") \u2014 [INCORRECT DISTRACTOR]:**
  This option is false or misleading. In Ghanaian examinations, examiners craft this distractor to test whether candidates confuse related principles or overlook key qualifying words in the question stem.

`;
    }
  }
  if (studentChosen !== null) {
    out += `### \u{1F4CA} Diagnostic Feedback on Your Answer
`;
    if (studentChosen === correctIndex) {
      out += `\u{1F31F} **Ayekoo! Excellent Work:** You correctly selected Option ${correctLetter}. You have demonstrated genuine mastery of this concept and answered exactly as required by WAEC/GES examiners.

`;
    } else {
      out += `\u26A0\uFE0F **Reviewing Your Choice (Option ${studentChosenLetter}):** You chose Option ${studentChosenLetter} ("${studentChosenText}"). While this may seem plausible at first glance, it is an intentional distractor. Review the option-by-option breakdown above to spot the trap and master the syllabus standard!

`;
    }
  }
  out += `### \u{1F4A1} Ghanaian Examiner Tips & Exam Strategy
`;
  const ctx = `${subjectName} ${text}`.toLowerCase();
  if (/science|bio|chem|phys|aquatic|habitat|cell/i.test(ctx)) {
    out += `\u2022 In Ghanaian Science examinations (NaCCA/WAEC), examiners award top marks for identifying precise biological relationships, environmental adaptations, and cause-and-effect balances.
\u2022 Always read the scenario carefully and identify whether the question is asking for an advantage, a disadvantage, an adaptation, or an impact.

`;
  } else if (/comput|ict|hardware|software|network/i.test(ctx)) {
    out += `\u2022 In Computing/ICT papers, WAEC examiners test specific technical terminology and hardware generations. Beware of confusing storage capacity with processing speed.
\u2022 Pay special attention to acronyms and component functions (e.g. CPU control unit vs ALU vs RAM).

`;
  } else if (/math|fraction|algebra|geometry/i.test(ctx)) {
    out += `\u2022 In Mathematics, double check your intermediate working and verify signs (+/-). Eliminating extreme or mathematically impossible options first saves critical exam time.

`;
  } else if (/social|governance|history|culture/i.test(ctx)) {
    out += `\u2022 In Social Studies, examiners look for balanced understanding of civic rights, constitutional duties, and sustainable environmental practices.

`;
  } else {
    out += `\u2022 In Ghanaian national examinations, careful reading of the question stem is key. Identify the operative action words before selecting your final answer.

`;
  }
  out += `### \u{1F1EC}\u{1F1ED} Everyday Ghanaian Context & Memory Aid
`;
  if (/aquatic|pond|habitat|fish|water/i.test(ctx)) {
    out += `Think of traditional fish ponds along the Volta Basin or coastal lagoons in Ada and Keta: when seasonal rains cease and water levels drop, the sudden change in temperature and oxygen makes survival difficult for organisms adapted to stable aquatic conditions. Remembering this real-life Ghanaian environment helps you quickly recall why water stability is such a vital habitat advantage!

`;
  } else if (/cell|living|biology/i.test(ctx)) {
    out += `Just like the walls of a secure compound house in a Ghanaian town protect everything inside while allowing members to enter and leave, living cell membranes selectively control what enters and leaves the cell.

`;
  } else {
    out += `Connecting your textbook concepts to familiar Ghanaian surroundings\u2014from our vibrant markets to our geography\u2014turns abstract ideas into permanent exam success.

`;
  }
  out += `Keep studying and practicing with dedication\u2014you are on the path to academic distinction!`;
  return out;
}
var handler = router({
  "GET /api/_healthcheck": [async () => json({ message: "Success" })],
  // ---------- ExamHub: Student Auth (Register / Login / Session) ----------
  "POST /api/auth/register": [
    async (ctx) => {
      const b = ctx.body || {};
      const accountType = b.accountType === "ges-promo" ? "ges-promo" : "student";
      const name2 = String(b.name || "").trim();
      const email = String(b.email || "").trim().toLowerCase();
      const password = String(b.password || "");
      if (!name2) return error("Full name is required", 400);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return error("Enter a valid email address", 400);
      if (password.length < 6) return error("Password must be at least 6 characters", 400);
      let schoolName = "";
      let gradeLevel = 4;
      let region = "";
      let promotionRank = "";
      if (accountType === "ges-promo") {
        region = String(b.region || "").trim();
        promotionRank = String(b.promotionRank || "").trim();
        if (!region) return error("Select your Ghana Region", 400);
        if (!promotionRank) return error("Select your Eligible Promotion Rank", 400);
        schoolName = `${region} (${promotionRank})`;
        gradeLevel = "GES-PROMO";
      } else {
        schoolName = String(b.schoolName || "").trim();
        const parsedLevel = normLevel(b.gradeLevel);
        if (parsedLevel === null) return error("Choose a valid grade or exam level", 400);
        gradeLevel = parsedLevel;
      }
      const { items: users } = await db.list("users", { limit: 1e3 });
      if (users.some((u) => String(u.email).toLowerCase() === email)) {
        return error("An account with this email already exists. Please sign in.", 409);
      }
      const passwordHash = hashPassword(password);
      const userRecord = {
        name: name2,
        email,
        accountType,
        schoolName,
        gradeLevel,
        region,
        promotionRank,
        passwordHash,
        passwordPlain: password,
        createdAt: Date.now()
      };
      const [userId] = await db.add("users", [userRecord]);
      const token = crypto10.randomBytes(24).toString("hex");
      await db.add("sessions", [{ userId, token, createdAt: Date.now() }]);
      return json(
        {
          token,
          user: publicUser({ id: userId, ...userRecord })
        },
        201
      );
    }
  ],
  "POST /api/auth/login": [
    async (ctx) => {
      const b = ctx.body || {};
      const email = String(b.email || "").trim().toLowerCase();
      const schoolCode = String(b.schoolCode || "").trim().toUpperCase();
      const studentIdentifier = String(b.studentIdentifier || b.studentName || b.name || "").trim().toLowerCase();
      const password = String(b.password || "");
      const { items: users } = await db.list("users", { limit: 1e4 });
      let user = null;
      if (schoolCode && studentIdentifier) {
        const normText = (val) => String(val || "").trim().toLowerCase().replace(/\s+/g, " ");
        const namesMatch = (a, b2) => {
          const na = normText(a);
          const nb = normText(b2);
          if (!na || !nb) return false;
          if (na === nb) return true;
          const ta = na.split(" ");
          const tb = nb.split(" ");
          if (ta.length >= 2 && ta.length === tb.length) {
            const sa = [...ta].sort().join(" ");
            const sb = [...tb].sort().join(" ");
            if (sa === sb) return true;
          }
          return false;
        };
        const { items: schools } = await db.list("schools", { limit: 1e3 });
        const matchedSchool = schools.find((sc) => String(sc.code || "").trim().toUpperCase() === schoolCode);
        const matchedSchoolId = matchedSchool ? String(matchedSchool.id || "") : "";
        const matchedSchoolName = matchedSchool ? String(matchedSchool.name || "").trim().toLowerCase() : "";
        const identNorm = normText(studentIdentifier);
        user = users.find((u) => {
          const uSchoolCode = String(u.schoolCode || "").trim().toUpperCase();
          const uSchoolId = String(u.schoolId || "");
          const uSchoolName = String(u.schoolName || "").trim().toLowerCase();
          const inSchool = uSchoolCode === schoolCode || matchedSchoolId && uSchoolId === matchedSchoolId || matchedSchoolName && uSchoolName === matchedSchoolName;
          if (!inSchool) return false;
          const uCode = normText(u.studentCode);
          const uId = normText(u.id);
          const uEmail = normText(u.email);
          return namesMatch(u.name, studentIdentifier) || uCode && uCode === identNorm || uId === identNorm || uEmail && uEmail === identNorm;
        });
        if (!user) {
          user = users.find((u) => {
            const uCodeUpper = String(u.studentCode || "").trim().toUpperCase();
            return uCodeUpper === schoolCode && namesMatch(u.name, studentIdentifier);
          });
        }
        if (!user) {
          return error(`Student not found for school code ${schoolCode}. Please verify your name or student ID.`, 404);
        }
        if (password && password !== "Student2026#" && !verifyUserPassword(password, user)) {
          return error("Incorrect password. Default is Student2026#", 401);
        }
      } else {
        if (!email || !password) return error("Enter your email and password", 400);
        user = authenticateUserByIdentifier(users, email, password);
        if (!user) {
          return error("Invalid email or password", 401);
        }
      }
      if (!user.passwordPlain && password) {
        await db.update("users", user.id, { ...user, passwordPlain: password });
      }
      let school = null;
      if (user.schoolId) {
        const { items: schools } = await db.list("schools", { limit: 1e3 });
        school = schools.find((s) => s.id === user.schoolId) || null;
      }
      const token = crypto10.randomBytes(24).toString("hex");
      await db.add("sessions", [{ userId: user.id, token, createdAt: Date.now() }]);
      return json({
        ok: true,
        token,
        user: publicUser(user),
        school
      });
    }
  ],
  "POST /api/school/login": [
    async (ctx) => {
      const b = ctx.body || {};
      const email = String(b.email || "").trim().toLowerCase();
      const password = String(b.password || "");
      if (!email) return error("Email is required", 400);
      if (!password) return error("Password is required", 400);
      const { items: users } = await db.list("users", { limit: 1e4 });
      const matchedUser = authenticateUserByIdentifier(users, email, password);
      if (!matchedUser) {
        return error("Invalid email or password", 401);
      }
      let school = null;
      if (matchedUser.schoolId) {
        const { items: schools } = await db.list("schools", { limit: 1e3 });
        school = schools.find((s) => s.id === matchedUser.schoolId) || null;
      }
      const token = crypto10.randomBytes(24).toString("hex");
      await db.add("sessions", [{ userId: matchedUser.id, token, createdAt: Date.now() }]);
      return json({
        ok: true,
        token,
        user: publicUser(matchedUser),
        school
      });
    }
  ],
  "POST /api/auth/recover": [
    async (ctx) => {
      const b = ctx.body || {};
      const email = String(b.email || "").trim().toLowerCase();
      const newPassword = typeof b.newPassword === "string" ? b.newPassword : "";
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return error("Enter the email address you registered with", 400);
      }
      const { items: users } = await db.list("users", { limit: 1e3 });
      const user = users.find((u) => String(u.email).toLowerCase() === email);
      if (!user) {
        return error("No registered account was found with that email address.", 404);
      }
      if (newPassword) {
        if (newPassword.length < 6) {
          return error("New password must be at least 6 characters", 400);
        }
        const passwordHash = hashPassword(newPassword);
        const updated = await db.update("users", user.id, {
          ...user,
          passwordHash,
          passwordPlain: newPassword,
          updatedAt: Date.now()
        });
        const token = crypto10.randomBytes(24).toString("hex");
        await db.add("sessions", [{ userId: user.id, token, createdAt: Date.now() }]);
        return json({
          ok: true,
          reset: true,
          recoveredPassword: newPassword,
          token,
          user: publicUser(updated || { ...user, passwordHash, passwordPlain: newPassword })
        });
      }
      let recoveredPassword = String(user.passwordPlain || "");
      let isTemporary = false;
      if (!recoveredPassword) {
        recoveredPassword = `Exam${crypto10.randomInt(1e3, 9999)}`;
        isTemporary = true;
        const passwordHash = hashPassword(recoveredPassword);
        await db.update("users", user.id, {
          ...user,
          passwordHash,
          passwordPlain: recoveredPassword,
          updatedAt: Date.now()
        });
      }
      return json({
        ok: true,
        accountName: user.name,
        email: user.email,
        gradeLabel: user.accountType === "ges-promo" ? user.promotionRank : typeof user.gradeLevel === "number" ? `Basic ${user.gradeLevel}` : String(user.gradeLevel),
        recoveredPassword,
        isTemporary
      });
    }
  ],
  "POST /api/auth/me": [
    async (ctx) => {
      const b = ctx.body || {};
      const user = await getUserByToken(b.token);
      if (!user) return error("Not signed in", 401);
      return json({ user: publicUser(user) });
    }
  ],
  "POST /api/auth/logout": [
    async (ctx) => {
      const b = ctx.body || {};
      if (b.token) {
        const { items: sessions } = await db.list("sessions", { limit: 1e3 });
        const matching = sessions.filter((s) => s.token === b.token).map((s) => s.id);
        if (matching.length > 0) await db.delete("sessions", matching);
      }
      return json({ ok: true });
    }
  ],
  "POST /api/user/change-password": [
    async (ctx) => {
      const b = ctx.body || {};
      const u = await getUserByToken(b.token);
      if (!u) return error("Not authorised", 401);
      const oldPassword = String(b.oldPassword || "");
      const newPassword = String(b.newPassword || "");
      if (newPassword.length < 6) {
        return error("New password must be at least 6 characters long", 400);
      }
      if (u.passwordPlain || u.passwordHash) {
        if (u.passwordPlain && u.passwordPlain !== oldPassword && !verifyPassword(oldPassword, u.passwordHash)) {
          return error("Current password is incorrect", 401);
        }
      }
      await db.update("users", u.id, {
        passwordPlain: newPassword,
        passwordHash: hashPassword(newPassword),
        updatedAt: Date.now()
      });
      return json({ ok: true, message: "Password changed successfully" });
    }
  ],
  "POST /api/user/profile/update": [
    async (ctx) => {
      const b = ctx.body || {};
      const u = await getUserByToken(b.token);
      if (!u) return error("Not authorised", 401);
      const { items: users } = await db.list("users", { limit: 1e4 });
      const newEmail = b.email !== void 0 ? String(b.email).trim().toLowerCase() : "";
      if (newEmail) {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)) {
          return error("Please enter a valid email address", 400);
        }
        const dup = users.find(
          (other) => String(other.id) !== String(u.id) && String(other.email || "").trim().toLowerCase() === newEmail
        );
        if (dup) return error("Another account already uses this email address", 409);
      }
      const updates = { updatedAt: Date.now() };
      if (b.name && String(b.name).trim()) updates.name = String(b.name).trim();
      if (newEmail) updates.email = newEmail;
      if (b.phone !== void 0) updates.phone = String(b.phone).trim();
      if (b.gradeLevel !== void 0 && b.gradeLevel !== "") {
        const norm = normLevel(b.gradeLevel);
        if (norm !== null) updates.gradeLevel = norm;
      }
      if (b.classSection !== void 0) updates.classSection = String(b.classSection).trim();
      const newSchoolName = b.schoolName !== void 0 ? String(b.schoolName).trim() : "";
      if (newSchoolName && isSchoolAdminRecord(u)) {
        updates.schoolName = newSchoolName;
      }
      await db.update("users", u.id, updates);
      if (newSchoolName && isSchoolAdminRecord(u) && u.schoolId) {
        await db.update("schools", String(u.schoolId), { name: newSchoolName, updatedAt: Date.now() });
      }
      const updatedUser = { ...u, ...updates };
      return json({ ok: true, user: publicUser(updatedUser) });
    }
  ],
  // ---------- Website: Contact Form & Staff Inbox ----------
  "POST /api/contact": [
    async (ctx) => {
      const b = ctx.body || {};
      const name2 = String(b.name || "").trim();
      const email = String(b.email || "").trim();
      const phone = String(b.phone || "").trim();
      const topic = String(b.topic || "Something else").trim();
      const message = String(b.message || "").trim();
      if (!name2) return error("Enter your name", 400);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return error("Enter a valid email address", 400);
      if (!message) return error("Enter a message", 400);
      if (name2.length > 100 || email.length > 200 || phone.length > 40 || topic.length > 100) {
        return error("One of the fields is too long", 400);
      }
      if (message.length > 4e3) return error("The message is too long (4000 characters maximum)", 400);
      const [id] = await db.add("messages", [{ name: name2, email, phone, topic, message, createdAt: Date.now() }]);
      if (!id) return error("Could not save your message. Please try again.", 500);
      sendContactNotification({ name: name2, email, phone, topic, message }).catch((err) => {
        console.warn("[Contact] Notice: Could not send email notification:", err?.message || err);
      });
      return json({ ok: true }, 201);
    }
  ],
  "GET /api/inbox/status": [
    async () => {
      const saved = await getInboxCode();
      return json({ configured: !!saved });
    }
  ],
  "POST /api/inbox/setup": [
    async (ctx) => {
      const b = ctx.body || {};
      const passcode = String(b.passcode || "").trim();
      if (await getInboxCode()) return error("The inbox passcode is already set", 409);
      if (passcode.length < 4) return error("The passcode must be at least 4 characters", 400);
      await db.add("settings", [{ key: "inbox", passcode }]);
      return json({ ok: true }, 201);
    }
  ],
  "POST /api/inbox/list": [
    async (ctx) => {
      const b = ctx.body || {};
      if (!await isStaff(b.passcode)) return error("Incorrect passcode", 401);
      const { items } = await db.list("messages", { limit: 500 });
      const messages = [...items].sort((a, c) => (c.createdAt || 0) - (a.createdAt || 0));
      return json({ messages });
    }
  ],
  "POST /api/inbox/:id/delete": [
    async (ctx) => {
      const b = ctx.body || {};
      if (!await isStaff(b.passcode)) return error("Incorrect passcode", 401);
      await db.delete("messages", [ctx.params.id]);
      return json({ deleted: true });
    }
  ],
  "POST /api/inbox/:id/reply": [
    async (ctx) => {
      const b = ctx.body || {};
      if (!await isStaff(b.passcode)) return error("Incorrect passcode", 401);
      const replyMessage = String(b.replyMessage || "").trim();
      if (!replyMessage) return error("Enter your reply message", 400);
      const { items } = await db.list("messages");
      const msg = items.find((m) => m.id === ctx.params.id);
      if (!msg) return error("Message not found", 404);
      try {
        await sendDirectReply({
          to: msg.email,
          toName: msg.name,
          subject: msg.topic || "Inquiry on Codecastic GH",
          replyMessage,
          originalMessage: msg.message
        });
        const now = Date.now();
        await db.update("messages", msg.id, {
          repliedAt: now,
          replyCount: (Number(msg.replyCount) || 0) + 1,
          lastReply: replyMessage
        });
        return json({ ok: true, repliedAt: now });
      } catch (e) {
        return error(e?.message || "Could not send reply email", 500);
      }
    }
  ],
  // ---------- ExamHub: Public (Student) ----------
  "GET /api/subjects": [
    async () => {
      await ensureSeed();
      await ensureTrackSeed();
      await ensureGesPromoRankSeed();
      const { items } = await db.list("subjects", { limit: 100 });
      const subjects = items.map((s) => ({ id: s.id, name: s.name })).sort((a, b) => a.name.localeCompare(b.name));
      return json({ subjects });
    }
  ],
  "GET /api/counts": [
    async () => {
      await ensureGesPromoRankSeed();
      const qs = await allQuestions();
      const counts = {};
      const yearsMap = {};
      const categoriesMap = {};
      const yearCounts = {};
      const categoryCounts = {};
      const addKeyCount = (key, yr, cat) => {
        counts[key] = (counts[key] || 0) + 1;
        if (yr) {
          yearsMap[key] = yearsMap[key] || [];
          if (!yearsMap[key].includes(yr)) yearsMap[key].push(yr);
          const yKey = `${key}|${yr}`;
          yearCounts[yKey] = (yearCounts[yKey] || 0) + 1;
        }
        if (cat) {
          categoriesMap[key] = categoriesMap[key] || [];
          if (!categoriesMap[key].includes(cat)) categoriesMap[key].push(cat);
          const cKey = `${key}|${cat}`;
          categoryCounts[cKey] = (categoryCounts[cKey] || 0) + 1;
        }
      };
      qs.forEach((q2) => {
        const subId = String(q2.subjectId || "");
        const lvl = String(q2.level || "");
        const yr = q2.year ? String(q2.year).trim() : "";
        const cat = q2.category ? String(q2.category).trim() : "";
        addKeyCount(`${subId}|${lvl}`, yr, cat);
        if (lvl.toUpperCase() === "BECE") {
          [7, 8, 9].forEach((jl) => addKeyCount(`${subId}|${jl}`, yr, cat));
        } else if (["7", "8", "9"].includes(lvl)) {
          addKeyCount(`${subId}|BECE`, yr, cat);
          [7, 8, 9].forEach((jl) => {
            if (String(jl) !== lvl) addKeyCount(`${subId}|${jl}`, yr, cat);
          });
        }
        if (["4", "5", "6"].includes(lvl)) {
          [4, 5, 6].forEach((pl) => {
            if (String(pl) !== lvl) addKeyCount(`${subId}|${pl}`, yr, cat);
          });
        }
        if (lvl.toUpperCase() === "WASSCE") {
          ["SHS 1", "SHS 2", "SHS 3", "SHS"].forEach((sl) => addKeyCount(`${subId}|${sl}`, yr, cat));
        } else if (["SHS 1", "SHS 2", "SHS 3", "SHS"].includes(lvl)) {
          addKeyCount(`${subId}|WASSCE`, yr, cat);
          ["SHS 1", "SHS 2", "SHS 3", "SHS"].forEach((sl) => {
            if (sl !== lvl) addKeyCount(`${subId}|${sl}`, yr, cat);
          });
        }
      });
      return json({ counts, yearsMap, categoriesMap, yearCounts, categoryCounts });
    }
  ],
  "GET /api/exam/timers": [
    async () => {
      const timers = await getExamTimers();
      return json({ timers });
    }
  ],
  "POST /api/admin/timers": [
    async (ctx) => {
      const b = ctx.body || {};
      if (!await isAdmin(b.passcode)) return error("Not authorised", 401);
      const inputTimers = b.timers || {};
      const current = await getExamTimers();
      const updated = { ...current };
      for (const [key, val] of Object.entries(inputTimers)) {
        const num = Number(val);
        if (num > 0 && num <= 360) {
          updated[key] = Math.round(num);
        }
      }
      const { items } = await db.list("settings", { limit: 100 });
      const existing = items.find((i) => i.key === "exam_timers");
      if (existing) {
        await db.update("settings", existing.id, { key: "exam_timers", timers: updated, updatedAt: Date.now() });
      } else {
        await db.add("settings", [{ key: "exam_timers", timers: updated, updatedAt: Date.now() }]);
      }
      return json({ ok: true, timers: updated });
    }
  ],
  "GET /api/exam/assignment/:id": [
    async (ctx) => {
      const asgnId = String(ctx.params.id || "");
      const { items: allAssignments } = await db.list("quiz_assignments", { limit: 1e3 });
      const asgn = allAssignments.find((a) => String(a.id) === asgnId);
      if (!asgn) return error("Assignment not found", 404);
      const orderedIds = Array.isArray(asgn.questionIds) ? asgn.questionIds.map(String) : [];
      const allQs = await allQuestions();
      const qMap = /* @__PURE__ */ new Map();
      for (const q2 of allQs) {
        qMap.set(String(q2.id), q2);
      }
      const questions = [];
      for (const qid of orderedIds) {
        const q2 = qMap.get(qid);
        if (!q2) continue;
        const qType = ["multiple_choice", "text", "file_upload"].includes(String(q2.type || "")) ? String(q2.type) : "multiple_choice";
        questions.push({
          id: String(q2.id),
          type: qType,
          text: String(q2.text || ""),
          imageUrl: q2.imageUrl || void 0,
          options: Array.isArray(q2.options) ? q2.options : [],
          correctIndex: q2.correctIndex,
          acceptedAnswer: q2.acceptedAnswer || "",
          longAnswer: Boolean(q2.longAnswer),
          allowedFileTypes: q2.allowedFileTypes || "any",
          explanation: q2.explanation || "",
          passage: q2.passage || void 0,
          passageTitle: q2.passageTitle || void 0,
          passageType: q2.passageType || void 0,
          category: q2.category || void 0,
          year: q2.year || void 0
        });
      }
      const finalQuestions = [...questions].sort(() => Math.random() - 0.5);
      return json({
        ok: true,
        assignment: {
          id: asgn.id,
          title: asgn.title,
          subjectName: asgn.subjectName,
          subjectId: asgn.subjectId,
          gradeLevel: asgn.gradeLevel,
          timerSeconds: asgn.timerSeconds || 60,
          teacherName: asgn.teacherName,
          questionCount: finalQuestions.length,
          questions: finalQuestions
        }
      });
    }
  ],
  "GET /api/exam/:level/:subjectId": [
    async (ctx) => {
      if (String(ctx.params.level).toLowerCase() === "assignment") {
        return error("Assignment route not found", 404);
      }
      const level = normLevel(ctx.params.level);
      if (level === null) return error("Invalid level", 400);
      const isPrimary = ["4", "5", "6"].includes(String(level));
      const isJhsOrBece = ["7", "8", "9", "BECE"].includes(String(level));
      const isShsOrWassce = ["SHS 1", "SHS 2", "SHS 3", "WASSCE", "SHS"].includes(String(level));
      const allSubjectLevelQs = (await allQuestions()).filter((q2) => {
        if (q2.subjectId !== ctx.params.subjectId) return false;
        const qLvl = String(q2.level ?? "");
        if (qLvl === String(level)) return true;
        if (isJhsOrBece && (qLvl === "BECE" || ["7", "8", "9"].includes(qLvl))) return true;
        if (isPrimary && ["4", "5", "6"].includes(qLvl)) return true;
        if (isShsOrWassce && (qLvl === "WASSCE" || ["SHS 1", "SHS 2", "SHS 3", "SHS"].includes(qLvl))) return true;
        return false;
      });
      const yearParam = ctx.query?.year;
      const catParam = ctx.query?.category;
      const limitParam = Number(ctx.query?.limit) || 0;
      const backfillParam = ctx.query?.backfill === "true";
      let qs = allSubjectLevelQs;
      if (yearParam && yearParam !== "all") {
        qs = qs.filter((q2) => String(q2.year || "").trim() === String(yearParam).trim());
      }
      if (catParam && catParam !== "all") {
        qs = qs.filter(
          (q2) => String(q2.category || "").toLowerCase().trim() === String(catParam).toLowerCase().trim()
        );
      }
      if (backfillParam && limitParam > 0 && qs.length < limitParam && allSubjectLevelQs.length > qs.length) {
        const existingIds = new Set(qs.map((q2) => q2.id));
        const needed = limitParam - qs.length;
        const pool2 = allSubjectLevelQs.filter((q2) => !existingIds.has(q2.id)).sort(() => Math.random() - 0.5).slice(0, needed);
        qs = [...qs, ...pool2];
      }
      const reqTok = String(ctx.query?.token || "").trim();
      const reqUser = reqTok ? await getUserByToken(reqTok) : null;
      const reqUserId = reqUser ? String(reqUser.id) : String(ctx.query?.userId || "").trim();
      if (reqUser && (reqUser.role === "parent" || reqUser.accountType === "parent")) {
        return error("Parent accounts cannot sit for student exams. Please view your wards' ExamHub performance from School Hub.", 403);
      }
      const isDemoUser = reqUser && isDemoAccount(reqUser) || reqUserId.toLowerCase().startsWith("demo-");
      const effectiveLimit = isDemoUser ? limitParam > 0 ? Math.min(limitParam, 5) : 5 : limitParam;
      const seenSet = /* @__PURE__ */ new Set();
      if (reqUserId) {
        if (reqUser && Array.isArray(reqUser.seenQuestionIds)) {
          for (const sqid of reqUser.seenQuestionIds) seenSet.add(String(sqid));
        } else {
          const { items: allUsers } = await db.list("users", { limit: 1e4 });
          const targetU = allUsers.find((usr) => String(usr.id) === reqUserId);
          if (targetU && Array.isArray(targetU.seenQuestionIds)) {
            for (const sqid of targetU.seenQuestionIds) seenSet.add(String(sqid));
          }
        }
        const { items: allResults } = await db.list("results", { limit: 1e4 });
        for (const resItem of allResults) {
          if (String(resItem.userId || "") !== reqUserId) continue;
          if (Array.isArray(resItem.details)) {
            for (const det of resItem.details) {
              const dqid = String(det?.questionId || det?.id || "");
              if (dqid) seenSet.add(dqid);
            }
          }
        }
      }
      const unseenQs = qs.filter((q2) => !seenSet.has(String(q2.id || ""))).sort(() => Math.random() - 0.5);
      const seenQs = qs.filter((q2) => seenSet.has(String(q2.id || ""))).sort(() => Math.random() - 0.5);
      const unseenRemaining = unseenQs.length;
      if (unseenQs.length > 0) {
        if (effectiveLimit > 0 && unseenQs.length >= effectiveLimit) {
          qs = unseenQs.slice(0, effectiveLimit);
        } else if (effectiveLimit > 0) {
          qs = [...unseenQs, ...seenQs.slice(0, effectiveLimit - unseenQs.length)];
        } else {
          qs = unseenQs;
        }
      } else {
        qs = effectiveLimit > 0 ? seenQs.slice(0, effectiveLimit) : seenQs;
      }
      const passageKeyOf = (q2) => {
        const p = String(q2?.passage || "").trim().toLowerCase().replace(/\s+/g, " ");
        const pt = String(q2?.passageTitle || "").trim().toLowerCase().replace(/\s+/g, " ");
        return p || pt ? `${pt}|${p}` : "";
      };
      const poolByPassage = /* @__PURE__ */ new Map();
      for (const aq of allSubjectLevelQs) {
        const pk = passageKeyOf(aq);
        if (pk) {
          const arr = poolByPassage.get(pk) || [];
          arr.push(aq);
          poolByPassage.set(pk, arr);
        }
      }
      const groupedQs = [];
      const includedIds = /* @__PURE__ */ new Set();
      const includedPassages = /* @__PURE__ */ new Set();
      for (const fq of qs) {
        const fid = String(fq.id || "");
        if (fid && includedIds.has(fid)) continue;
        const pk = passageKeyOf(fq);
        if (pk && poolByPassage.has(pk)) {
          if (includedPassages.has(pk)) continue;
          includedPassages.add(pk);
          for (const sib of poolByPassage.get(pk) || []) {
            const sid = String(sib.id || "");
            if (sid && !includedIds.has(sid)) {
              groupedQs.push(sib);
              includedIds.add(sid);
            }
          }
        } else {
          groupedQs.push(fq);
          if (fid) includedIds.add(fid);
        }
      }
      qs = groupedQs;
      if (isDemoUser && qs.length > 5) {
        qs = qs.slice(0, 5);
      }
      return json({
        questions: qs.map((q2) => ({
          id: q2.id,
          text: q2.text,
          options: q2.options,
          correctIndex: q2.correctIndex,
          explanation: q2.explanation || "",
          passage: q2.passage || void 0,
          passageTitle: q2.passageTitle || void 0,
          passageType: q2.passageType || void 0,
          year: q2.year || void 0,
          category: q2.category || void 0
        })),
        unseenRemaining,
        demoLimited: isDemoUser,
        maxDemoQuestions: isDemoUser ? 5 : null
      });
    }
  ],
  "POST /api/exam/submit": [
    async (ctx) => {
      const b = ctx.body || {};
      const user = await getUserByToken(b.token);
      const studentName = String(user?.name || b.studentName || "").trim();
      const schoolName = String(user?.schoolName || b.schoolName || "").trim();
      const studentEmail = String(user?.email || b.studentEmail || "").trim();
      let level = normLevel(b.level) || (user?.gradeLevel ? normLevel(user.gradeLevel) : null) || 8;
      const subjectId = String(b.subjectId || "");
      const answers = b.answers || {};
      const questionIds = Array.isArray(b.questionIds) ? b.questionIds.map(String) : [];
      if (!studentName) return error("Please sign in before submitting an exam", 401);
      let qs = [];
      const allQs = await allQuestions();
      let resolvedSubjectName = "";
      if (b.assignmentId) {
        const { items: allAssignments } = await db.list("quiz_assignments", { limit: 1e3 });
        const asgn = allAssignments.find((a) => String(a.id) === String(b.assignmentId));
        if (asgn) {
          if (asgn.gradeLevel && normLevel(asgn.gradeLevel)) {
            level = normLevel(asgn.gradeLevel) || level;
          }
          resolvedSubjectName = asgn.subjectName || "";
          if (Array.isArray(asgn.questionIds) && asgn.questionIds.length > 0) {
            const asgnSet = new Set(asgn.questionIds.map(String));
            qs = allQs.filter((q2) => asgnSet.has(String(q2.id)));
          }
        }
      }
      if (qs.length === 0 && questionIds.length > 0) {
        const qSet = new Set(questionIds);
        qs = allQs.filter((q2) => qSet.has(String(q2.id)));
      }
      if (qs.length === 0) {
        if (!subjectId) return error("Subject is required", 400);
        const allLevelQs = allQs.filter((q2) => q2.subjectId === subjectId && (q2.level === level || String(q2.level) === String(level)));
        if (allLevelQs.length === 0) return error("There are no questions for this level and subject", 400);
        const qSet = new Set(questionIds);
        qs = questionIds.length > 0 ? allLevelQs.filter((q2) => qSet.has(q2.id)) : allLevelQs;
        if (qs.length === 0) return error("No matching questions found for this exam submission", 400);
      }
      const textAnswers = b.textAnswers && typeof b.textAnswers === "object" ? b.textAnswers : {};
      const fileAnswers = b.fileAnswers && typeof b.fileAnswers === "object" ? b.fileAnswers : {};
      let score = 0;
      let autoGradedCount = 0;
      const review = qs.map((q2) => {
        const qType = ["multiple_choice", "text", "file_upload"].includes(String(q2.type || "")) ? String(q2.type) : "multiple_choice";
        const chosen = typeof answers[q2.id] === "number" ? answers[q2.id] : null;
        const studentText = typeof textAnswers[q2.id] === "string" ? textAnswers[q2.id].trim() : "";
        const acceptedAnswer = String(q2.acceptedAnswer || "").trim();
        const rawFile = fileAnswers[q2.id];
        const fileAnswer = rawFile && typeof rawFile === "object" && rawFile.name && rawFile.dataUrl ? {
          name: String(rawFile.name),
          type: String(rawFile.type || "application/octet-stream"),
          size: Number(rawFile.size || 0),
          dataUrl: String(rawFile.dataUrl)
        } : null;
        let correct = false;
        let pendingReview = false;
        if (qType === "text") {
          if (acceptedAnswer) {
            autoGradedCount += 1;
            const acceptedList = acceptedAnswer.split(",").map((a) => a.trim().toLowerCase()).filter(Boolean);
            correct = studentText !== "" && acceptedList.includes(studentText.toLowerCase());
            if (correct) score += 1;
          } else {
            pendingReview = true;
          }
        } else if (qType === "file_upload") {
          pendingReview = true;
        } else {
          autoGradedCount += 1;
          correct = chosen === q2.correctIndex;
          if (correct) score += 1;
        }
        return {
          id: q2.id,
          questionId: q2.id,
          type: qType,
          text: String(q2.text || ""),
          imageUrl: q2.imageUrl || null,
          options: Array.isArray(q2.options) ? q2.options : [],
          correctIndex: q2.correctIndex ?? 0,
          chosen,
          selected: chosen,
          textAnswer: studentText || null,
          acceptedAnswer: acceptedAnswer || null,
          fileAnswer,
          pendingReview,
          correct,
          isCorrect: correct,
          explanation: q2.explanation || ""
        };
      });
      const { items: subjects } = await db.list("subjects", { limit: 100 });
      const subj = subjects.find((s) => s.id === subjectId) || PROMOTION_RANK_ITEMS.find((r) => r.id === subjectId);
      const total = qs.length;
      const gradingDenominator = autoGradedCount > 0 ? autoGradedCount : total;
      const percent = gradingDenominator > 0 ? Math.round(score / gradingDenominator * 100) : 0;
      const finalSubjectName = resolvedSubjectName || (subj ? subj.name : b.subjectName || "General");
      let beceGrade = null;
      let beceGradeValue = null;
      let beceRemark = null;
      if (total === 100) {
        if (percent >= 90) {
          beceGrade = "Grade 1";
          beceGradeValue = 1;
          beceRemark = "Highest Distinction";
        } else if (percent >= 80) {
          beceGrade = "Grade 2";
          beceGradeValue = 2;
          beceRemark = "Higher Distinction";
        } else if (percent >= 70) {
          beceGrade = "Grade 3";
          beceGradeValue = 3;
          beceRemark = "High Pass";
        } else if (percent >= 60) {
          beceGrade = "Grade 4";
          beceGradeValue = 4;
          beceRemark = "Pass";
        } else if (percent >= 55) {
          beceGrade = "Grade 5";
          beceGradeValue = 5;
          beceRemark = "Pass";
        } else if (percent >= 50) {
          beceGrade = "Grade 6";
          beceGradeValue = 6;
          beceRemark = "Standard Pass";
        } else if (percent >= 40) {
          beceGrade = "Grade 7";
          beceGradeValue = 7;
          beceRemark = "Pass";
        } else if (percent >= 35) {
          beceGrade = "Grade 8";
          beceGradeValue = 8;
          beceRemark = "Pass";
        } else {
          beceGrade = "Grade 9";
          beceGradeValue = 9;
          beceRemark = "Remedial";
        }
      }
      const isDemoSubmission = user && isDemoAccount(user) || isDemoAccount({
        id: b.userId,
        email: studentEmail,
        schoolId: b.schoolId,
        schoolCode: b.schoolCode
      });
      if (!isDemoSubmission) {
        await db.add("results", [
          {
            userId: user?.id || null,
            studentName,
            studentEmail,
            schoolName,
            level,
            subjectId,
            subjectName: finalSubjectName,
            score,
            total,
            percent,
            beceGrade,
            beceGradeValue,
            beceRemark,
            details: review,
            assignmentId: b.assignmentId ? String(b.assignmentId) : null,
            createdAt: Date.now()
          }
        ]);
        if (user?.id) {
          const answeredIds = review.map((r) => String(r?.id || "")).filter(Boolean);
          if (answeredIds.length > 0) {
            const prevSeen = Array.isArray(user.seenQuestionIds) ? user.seenQuestionIds.map(String) : [];
            const mergedSeen = Array.from(/* @__PURE__ */ new Set([...prevSeen, ...answeredIds]));
            await db.update("users", user.id, { seenQuestionIds: mergedSeen });
          }
        }
      }
      return json({ score, total, totalQuestions: total, percent, beceGrade, beceGradeValue, beceRemark, review, details: review, demoNotSaved: isDemoSubmission });
    }
  ],
  "POST /api/student/history": [
    async (ctx) => {
      const b = ctx.body || {};
      const tokenUser = await getUserByToken(b.token);
      const user = tokenUser || (b.studentEmail || b.userId || b.studentName ? {
        id: b.userId,
        email: b.studentEmail,
        name: b.studentName
      } : null);
      if (!user && !b.studentEmail && !b.userId && !b.studentName) return error("Not authorised", 401);
      const targetEmail = String(user?.email || b.studentEmail || "").trim().toLowerCase();
      const targetUserId = String(user?.id || b.userId || "").trim();
      const targetName = String(user?.name || b.studentName || "").trim().toLowerCase();
      const { items: allResults } = await db.list("results", { limit: 5e3 });
      const myResults = allResults.filter((r) => {
        const rUserId = String(r.userId || "").trim();
        const rEmail = String(r.studentEmail || "").trim().toLowerCase();
        const rName = String(r.studentName || "").trim().toLowerCase();
        return targetUserId && rUserId && rUserId === targetUserId || targetEmail && rEmail && rEmail === targetEmail || targetName && rName && rName === targetName;
      }).sort((a, b2) => (b2.createdAt || 0) - (a.createdAt || 0));
      const examsTaken = myResults.length;
      const avgScore = examsTaken > 0 ? Math.round(myResults.reduce((sum, r) => sum + (Number(r.percent) || 0), 0) / examsTaken) : 0;
      const passRate = examsTaken > 0 ? Math.round(
        myResults.filter((r) => (Number(r.percent) || 0) >= 50).length / examsTaken * 100
      ) : 0;
      return json({
        examsTaken,
        avgScore,
        passRate,
        recentResults: myResults.slice(0, 25).map((r) => ({
          id: r.id,
          subjectName: r.subjectName,
          score: r.score,
          total: r.total,
          percent: r.percent,
          submittedAt: r.createdAt,
          createdAt: r.createdAt
        }))
      });
    }
  ],
  // ---------- ExamHub: Offline Pack & Sync ----------
  "GET /api/offline/pack": [
    async (ctx) => {
      const reqLevel = ctx.query?.level || "";
      const reqTrack = ctx.query?.track || "";
      const normLvl = reqLevel ? /^\d+$/.test(reqLevel) ? Number(reqLevel) : reqLevel : null;
      const track = reqTrack.trim();
      const isJhsOrBece = ["7", "8", "9", "BECE"].includes(String(normLvl)) || track === "basic" || track === "bece";
      const isShsOrWassce = ["SHS 1", "SHS 2", "SHS 3", "WASSCE", "SHS"].includes(String(normLvl)) || track === "shs" || track === "wassce";
      const isGtle = normLvl === "GTLE" || track === "gtle";
      const isGes = normLvl === "GES-PROMO" || track === "ges-promotion";
      const { items: allQs } = await db.list("questions", { limit: 1e4 });
      const matchedQuestions = allQs.filter((q2) => {
        const qLvl = String(q2.level || "");
        if (normLvl !== null && qLvl === String(normLvl)) return true;
        if (isJhsOrBece && ["4", "5", "6", "7", "8", "9", "BECE"].includes(qLvl)) return true;
        if (isShsOrWassce && ["SHS 1", "SHS 2", "SHS 3", "WASSCE", "SHS"].includes(qLvl)) return true;
        if (isGtle && qLvl === "GTLE") return true;
        if (isGes && ["GES-PROMO", "AD II", "AD I", "DD", "DIR II", "DIR I"].includes(qLvl)) return true;
        if (normLvl === null && !track) return true;
        return false;
      }).map((q2) => ({
        id: q2.id,
        subjectId: q2.subjectId,
        level: q2.level,
        text: q2.text,
        options: q2.options || [],
        correctIndex: typeof q2.correctIndex === "number" ? q2.correctIndex : 0,
        explanation: q2.explanation || "",
        year: q2.year || null,
        category: q2.category || null
      }));
      const { items: allSubjects } = await db.list("subjects", { limit: 200 });
      const safeSubjects = allSubjects.map((s) => ({ id: s.id, name: s.name }));
      return json({
        ok: true,
        track,
        level: normLvl,
        subjects: safeSubjects,
        questions: matchedQuestions,
        totalQuestions: matchedQuestions.length,
        generatedAt: Date.now()
      });
    }
  ],
  "POST /api/offline/sync-batch": [
    async (ctx) => {
      const b = ctx.body || {};
      const submissions = Array.isArray(b.submissions) ? b.submissions : [];
      if (submissions.length === 0) return json({ ok: true, syncedCount: 0 });
      const { items: allResults } = await db.list("results", { limit: 1e4 });
      const existingIds = new Set(allResults.map((r) => r.id));
      const toAdd = [];
      const syncedIds = [];
      for (const sub of submissions) {
        const subId = String(sub.id || "").trim() || crypto10.randomUUID();
        if (existingIds.has(subId)) {
          syncedIds.push(subId);
          continue;
        }
        toAdd.push({
          id: subId,
          userId: sub.userId || "",
          studentName: sub.studentName || "Candidate",
          studentEmail: sub.studentEmail || "",
          schoolId: sub.schoolId || "",
          schoolName: sub.schoolName || "",
          classSection: sub.classSection || "",
          level: sub.level,
          subjectId: sub.subjectId || "",
          subjectName: sub.subjectName || "Subject",
          score: Number(sub.score) || 0,
          total: Number(sub.total) || 0,
          totalQuestions: Number(sub.total) || 0,
          percent: Number(sub.percent) || 0,
          passed: !!sub.passed,
          details: Array.isArray(sub.details) ? sub.details : [],
          createdAt: Number(sub.timestamp) || Date.now(),
          syncedAt: Date.now(),
          offlineOrigin: true
        });
        existingIds.add(subId);
        syncedIds.push(subId);
      }
      if (toAdd.length > 0) {
        await db.add("results", toAdd);
      }
      return json({
        ok: true,
        syncedCount: syncedIds.length,
        syncedIds
      });
    }
  ],
  "POST /api/school/lab/import": [
    async (ctx) => {
      const b = ctx.body || {};
      const results = Array.isArray(b.results) ? b.results : Array.isArray(b.data?.results) ? b.data.results : [];
      if (results.length === 0) return error("No test results found in payload", 400);
      const { items: allResults } = await db.list("results", { limit: 1e4 });
      const existingIds = new Set(allResults.map((r) => r.id));
      const toAdd = [];
      for (const item of results) {
        const itemId = String(item.id || "").trim() || crypto10.randomUUID();
        if (existingIds.has(itemId)) continue;
        toAdd.push({
          id: itemId,
          userId: item.userId || "",
          studentName: item.studentName || "Candidate",
          studentEmail: item.studentEmail || "",
          schoolId: item.schoolId || b.schoolId || "",
          schoolName: item.schoolName || b.schoolName || "",
          classSection: item.classSection || "",
          level: item.level,
          subjectId: item.subjectId || "",
          subjectName: item.subjectName || "Subject",
          score: Number(item.score) || 0,
          total: Number(item.total) || 0,
          totalQuestions: Number(item.total) || 0,
          percent: Number(item.percent) || 0,
          passed: !!item.passed,
          details: Array.isArray(item.details) ? item.details : [],
          createdAt: Number(item.timestamp) || Date.now(),
          importedAt: Date.now(),
          importedFromLab: true
        });
        existingIds.add(itemId);
      }
      if (toAdd.length > 0) {
        await db.add("results", toAdd);
      }
      return json({
        ok: true,
        importedCount: toAdd.length,
        message: `Successfully imported ${toAdd.length} lab test attempts.`
      });
    }
  ],
  // ---------- School Portal: Student & Teacher Management ----------
  "POST /api/school/students/add": [
    async (ctx) => {
      const b = ctx.body || {};
      const u = await getUserByToken(b.token);
      if (!u || !["school_admin", "teacher", "admin"].includes(u.role)) {
        return error("Not authorised", 403);
      }
      const schoolId = String(u.schoolId || "");
      const schoolName = String(u.schoolName || "");
      const schoolCode = String(u.schoolCode || "");
      const name2 = String(b.name || "").trim();
      const gender = String(b.gender || "").trim();
      if (!name2) return error("Student name is required", 400);
      const { items: allUsers } = await db.list("users", { limit: 5e3 });
      const existingSchoolStudents = allUsers.filter(
        (usr) => (String(usr.schoolId) === schoolId || String(usr.schoolCode) === schoolCode) && (usr.role === "student" || usr.accountType === "student")
      );
      const regNumber = existingSchoolStudents.length + 1;
      const cleanPrefix = schoolCode || "SCH";
      const studentId = crypto10.randomUUID();
      let studentCode = String(b.studentCode || b.studentId || "").trim();
      if (!studentCode || studentCode.startsWith("STU-")) {
        studentCode = `${cleanPrefix}-${String(regNumber).padStart(3, "0")}`;
      }
      let email = String(b.email || "").trim().toLowerCase();
      const cleanSchool = (schoolCode || "sch").toLowerCase().replace(/[^a-z0-9]/g, "");
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        email = `${cleanSchool}.${studentId.slice(0, 8)}@student.codecasticgh.com`;
      }
      const gradeLevel = b.gradeLevel ?? 4;
      const classSection = String(b.classSection || "").trim();
      const password = String(b.password || "Student2026#");
      const newStudent = {
        id: studentId,
        name: name2,
        gender,
        email,
        studentCode,
        role: "student",
        accountType: "student",
        schoolId,
        schoolName,
        schoolCode,
        gradeLevel,
        classSection,
        passwordPlain: password,
        passwordHash: hashPassword(password),
        createdAt: Date.now()
      };
      await db.add("users", [newStudent]);
      return json({ ok: true, student: publicUser(newStudent) }, 201);
    }
  ],
  "POST /api/school/students/bulk": [
    async (ctx) => {
      const b = ctx.body || {};
      const u = await getUserByToken(b.token);
      if (!u || !["school_admin", "teacher", "admin"].includes(u.role)) {
        return error("Not authorised", 403);
      }
      const schoolId = String(u.schoolId || "");
      const schoolName = String(u.schoolName || "");
      const schoolCode = String(u.schoolCode || "");
      const cleanSchool = (schoolCode || "sch").toLowerCase().replace(/[^a-z0-9]/g, "");
      const cleanPrefix = schoolCode || "SCH";
      const { items: allUsers } = await db.list("users", { limit: 5e3 });
      let existingCount = allUsers.filter(
        (usr) => (String(usr.schoolId) === schoolId || String(usr.schoolCode) === schoolCode) && (usr.role === "student" || usr.accountType === "student")
      ).length;
      const studentRows = Array.isArray(b.students) ? b.students : [];
      if (studentRows.length === 0) return error("No student records provided", 400);
      const added = [];
      const skipped = [];
      const toAdd = [];
      for (let i = 0; i < studentRows.length; i++) {
        const row = studentRows[i] || {};
        const name2 = String(row.name || "").trim();
        if (!name2) {
          skipped.push({ row: i + 1, reason: "Student name is required" });
          continue;
        }
        existingCount++;
        const sid = crypto10.randomUUID();
        let studentCode = String(row.studentCode || row.studentId || "").trim();
        if (!studentCode || studentCode.startsWith("STU-")) {
          studentCode = `${cleanPrefix}-${String(existingCount).padStart(3, "0")}`;
        }
        let email = String(row.email || "").trim().toLowerCase();
        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          email = `${cleanSchool}.${sid.slice(0, 8)}@student.codecasticgh.com`;
        }
        const gender = String(row.gender || "").trim();
        const pw = String(row.password || "Student2026#");
        const record = {
          id: sid,
          name: name2,
          gender,
          email,
          studentCode,
          role: "student",
          accountType: "student",
          schoolId,
          schoolName,
          schoolCode,
          gradeLevel: row.gradeLevel ?? 4,
          classSection: String(row.classSection || "").trim(),
          passwordPlain: pw,
          passwordHash: hashPassword(pw),
          createdAt: Date.now()
        };
        toAdd.push(record);
        added.push(publicUser(record));
      }
      if (toAdd.length > 0) {
        await db.add("users", toAdd);
      }
      return json({
        ok: true,
        addedCount: added.length,
        skippedCount: skipped.length,
        added,
        skipped
      });
    }
  ],
  "POST /api/school/students": [
    async (ctx) => {
      const b = ctx.body || {};
      const u = await getUserByToken(b.token);
      if (!u) return error("Not authorised", 401);
      const schoolId = String(u.schoolId || b.schoolId || "");
      if (!schoolId) return error("School ID required", 400);
      const { items: allUsers } = await db.list("users", { limit: 5e3 });
      const { items: allResults } = await db.list("results", { limit: 1e4 });
      const examsMap = {};
      const scoresMap = {};
      for (const r of allResults) {
        if (String(r.schoolId) === schoolId && r.userId) {
          const uid = String(r.userId);
          examsMap[uid] = (examsMap[uid] || 0) + 1;
          if (!scoresMap[uid]) scoresMap[uid] = [];
          scoresMap[uid].push(Number(r.percent) || 0);
        }
      }
      const students = allUsers.filter((usr) => String(usr.schoolId) === schoolId && (usr.role === "student" || usr.accountType === "student")).map((usr) => {
        const pub = publicUser(usr);
        const scores = scoresMap[pub.id] || [];
        pub.examsTaken = examsMap[pub.id] || 0;
        pub.avgScore = scores.length > 0 ? Math.round(scores.reduce((a, b2) => a + b2, 0) / scores.length) : 0;
        return pub;
      }).sort((a, b2) => a.name.localeCompare(b2.name));
      return json({ students });
    }
  ],
  "POST /api/school/students/delete": [
    async (ctx) => {
      const b = ctx.body || {};
      const u = await getUserByToken(b.token);
      if (!u || !["school_admin", "admin"].includes(u.role)) {
        return error("Not authorised", 403);
      }
      const schoolId = String(u.schoolId || "");
      const studentId = String(b.studentId || "").trim();
      const { items: users } = await db.list("users", { limit: 5e3 });
      const target = users.find((usr) => usr.id === studentId && String(usr.schoolId) === schoolId);
      if (target) {
        await db.delete("users", [target.id]);
      }
      return json({ ok: true });
    }
  ],
  "POST /api/school/students/update": [
    async (ctx) => {
      const b = ctx.body || {};
      const u = await getUserByToken(b.token);
      if (!u || !isSchoolAdminRecord(u) && !["school_admin", "admin"].includes(u.role)) return error("Not authorised", 403);
      const schoolId = String(u.schoolId || "");
      const schoolCode = String(u.schoolCode || "");
      const schoolName = String(u.schoolName || "");
      const studentId = String(b.studentId || "").trim();
      if (!studentId) return error("Student ID is required", 400);
      const { items: users } = await db.list("users", { limit: 5e3 });
      const target = users.find((usr) => usr.id === studentId && matchesSchool(usr, schoolId, schoolCode, schoolName));
      if (!target) return error("Student not found in your school", 404);
      const updates = { updatedAt: Date.now() };
      if (b.name && String(b.name).trim()) updates.name = String(b.name).trim();
      if (b.gender !== void 0) updates.gender = String(b.gender).trim();
      if (b.gradeLevel !== void 0 && b.gradeLevel !== "") updates.gradeLevel = normLevel(b.gradeLevel) ?? b.gradeLevel;
      if (b.classSection !== void 0) updates.classSection = String(b.classSection).trim();
      if (b.studentCode && String(b.studentCode).trim()) updates.studentCode = String(b.studentCode).trim();
      if (b.dob !== void 0) updates.dob = String(b.dob).trim();
      if (b.guardianName !== void 0) updates.guardianName = String(b.guardianName).trim();
      if (b.guardianEmail !== void 0) updates.guardianEmail = String(b.guardianEmail).trim().toLowerCase();
      if (b.guardianPhone !== void 0) updates.guardianPhone = String(b.guardianPhone).trim();
      if (b.medicalNotes !== void 0) updates.medicalNotes = String(b.medicalNotes).trim();
      if (b.emergencyContact !== void 0) updates.emergencyContact = String(b.emergencyContact).trim();
      if (b.newPassword && String(b.newPassword).length >= 6) {
        updates.passwordPlain = String(b.newPassword);
        updates.passwordHash = hashPassword(String(b.newPassword));
      }
      await db.update("users", target.id, updates);
      return json({ ok: true });
    }
  ],
  "POST /api/school/teachers": [
    async (ctx) => {
      const b = ctx.body || {};
      const u = await getUserByToken(b.token);
      if (!u) return error("Not authorised", 401);
      const schoolId = String(u.schoolId || b.schoolId || "");
      const schoolCode = String(u.schoolCode || b.schoolCode || "");
      const schoolName = String(u.schoolName || b.schoolName || "");
      const { items: allUsers } = await db.list("users", { limit: 5e3 });
      const teachers = allUsers.filter((usr) => matchesSchool(usr, schoolId, schoolCode, schoolName) && isTeacherRecord(usr)).map((usr) => publicUser(usr));
      return json({ teachers });
    }
  ],
  "POST /api/school/teachers/add": [
    async (ctx) => {
      const b = ctx.body || {};
      const u = await getUserByToken(b.token);
      if (!u || !["school_admin", "admin"].includes(u.role)) return error("Not authorised", 403);
      const schoolId = String(u.schoolId || "");
      const schoolName = String(u.schoolName || "");
      const schoolCode = String(u.schoolCode || "");
      const name2 = String(b.name || "").trim();
      const gender = String(b.gender || "").trim();
      const email = String(b.email || "").trim().toLowerCase();
      const pw = String(b.password || "Teacher2026#");
      if (!name2 || !email) return error("Teacher name and email required", 400);
      const teacherId = crypto10.randomUUID();
      const teacherRecord = {
        id: teacherId,
        name: name2,
        gender,
        email,
        role: "teacher",
        accountType: "teacher",
        schoolId,
        schoolName,
        schoolCode,
        assignedSubjects: Array.isArray(b.assignedSubjects) ? b.assignedSubjects : [],
        assignedLevels: Array.isArray(b.assignedLevels) ? b.assignedLevels : [],
        gradeLevel: 8,
        passwordPlain: pw,
        passwordHash: hashPassword(pw),
        createdAt: Date.now()
      };
      await db.add("users", [teacherRecord]);
      return json({ ok: true, teacher: publicUser(teacherRecord) }, 201);
    }
  ],
  "POST /api/school/teachers/delete": [
    async (ctx) => {
      const b = ctx.body || {};
      const u = await getUserByToken(b.token);
      if (!u || !["school_admin", "admin"].includes(u.role)) return error("Not authorised", 403);
      const teacherId = String(b.teacherId || "").trim();
      await db.delete("users", [teacherId]);
      return json({ ok: true });
    }
  ],
  "POST /api/school/teachers/update": [
    async (ctx) => {
      const b = ctx.body || {};
      const u = await getUserByToken(b.token);
      if (!u || !["school_admin", "admin"].includes(u.role)) return error("Not authorised", 403);
      const schoolId = String(u.schoolId || "");
      const schoolCode = String(u.schoolCode || "");
      const schoolName = String(u.schoolName || "");
      const teacherId = String(b.teacherId || "").trim();
      if (!teacherId) return error("Teacher ID is required", 400);
      const { items: users } = await db.list("users", { limit: 5e3 });
      const target = users.find((usr) => usr.id === teacherId && matchesSchool(usr, schoolId, schoolCode, schoolName));
      if (!target) return error("Teacher not found in your school", 404);
      const updates = { updatedAt: Date.now() };
      if (b.name && String(b.name).trim()) updates.name = String(b.name).trim();
      if (b.gender !== void 0) updates.gender = String(b.gender).trim();
      if (b.phone !== void 0) updates.phone = String(b.phone).trim();
      if (b.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email)) updates.email = String(b.email).trim().toLowerCase();
      if (Array.isArray(b.assignedSubjects)) updates.assignedSubjects = b.assignedSubjects;
      if (Array.isArray(b.assignedLevels)) updates.assignedLevels = b.assignedLevels;
      if (b.newPassword && String(b.newPassword).length >= 6) {
        updates.passwordPlain = String(b.newPassword);
        updates.passwordHash = hashPassword(String(b.newPassword));
      }
      await db.update("users", target.id, updates);
      return json({ ok: true });
    }
  ],
  "POST /api/school/performance": [
    async (ctx) => {
      const b = ctx.body || {};
      const u = await getUserByToken(b.token);
      if (!u || !isSchoolAdminRecord(u) && !["school_admin", "admin", "superadmin"].includes(u.role)) return error("Not authorised", 403);
      const schoolId = String(u.schoolId || b.schoolId || "");
      const schoolCode = String(u.schoolCode || b.schoolCode || "");
      const schoolName = String(u.schoolName || b.schoolName || "");
      const { items: allUsers } = await db.list("users", { limit: 5e3 });
      const { items: allResults } = await db.list("results", { limit: 1e4 });
      const students = allUsers.filter((usr) => matchesSchool(usr, schoolId, schoolCode, schoolName) && !isTeacherRecord(usr) && (usr.role === "student" || usr.accountType === "student"));
      const teachers = allUsers.filter((usr) => matchesSchool(usr, schoolId, schoolCode, schoolName) && isTeacherRecord(usr));
      const schoolResults = allResults.filter((r) => schoolId && String(r.schoolId) === schoolId || schoolCode && String(r.schoolCode) === schoolCode);
      const studentGenderMap = {};
      let maleCount = 0;
      let femaleCount = 0;
      for (const st of students) {
        const g = String(st.gender || "").trim().toLowerCase();
        if (g === "male" || g === "m") maleCount++;
        else if (g === "female" || g === "f") femaleCount++;
        studentGenderMap[st.id] = st.gender || "";
      }
      const totalExams = schoolResults.length;
      const passedExams = schoolResults.filter((r) => r.passed || (Number(r.percent) || 0) >= 50).length;
      const overallPassRate = totalExams > 0 ? Math.round(passedExams / totalExams * 100) : 0;
      const overallAvg = totalExams > 0 ? Math.round(schoolResults.reduce((a, r) => a + (Number(r.percent) || 0), 0) / totalExams) : 0;
      const malePercents = [];
      const femalePercents = [];
      let malePassed = 0;
      let femalePassed = 0;
      const subjectStats = {};
      const levelStats = {};
      for (const r of schoolResults) {
        const pct = Number(r.percent) || 0;
        const isPass = Boolean(r.passed || pct >= 50);
        const g = String(r.gender || studentGenderMap[String(r.userId)] || "").trim().toLowerCase();
        if (g === "male" || g === "m") {
          malePercents.push(pct);
          if (isPass) malePassed++;
        } else if (g === "female" || g === "f") {
          femalePercents.push(pct);
          if (isPass) femalePassed++;
        }
        const sName = String(r.subjectName || "General");
        if (!subjectStats[sName]) {
          subjectStats[sName] = { subjectName: sName, examsCount: 0, totalPercent: 0, passedCount: 0 };
        }
        subjectStats[sName].examsCount++;
        subjectStats[sName].totalPercent += pct;
        if (isPass) subjectStats[sName].passedCount++;
        const lvl = String(r.level || "Other");
        const lvlLabel = /^\d+$/.test(lvl) ? `Basic ${lvl}` : lvl;
        if (!levelStats[lvlLabel]) {
          levelStats[lvlLabel] = { levelLabel: lvlLabel, examsCount: 0, totalPercent: 0, passedCount: 0 };
        }
        levelStats[lvlLabel].examsCount++;
        levelStats[lvlLabel].totalPercent += pct;
        if (isPass) levelStats[lvlLabel].passedCount++;
      }
      const subjectBreakdown = Object.values(subjectStats).map((s) => ({
        subjectName: s.subjectName,
        examsCount: s.examsCount,
        avgPercent: s.examsCount > 0 ? Math.round(s.totalPercent / s.examsCount) : 0,
        passRate: s.examsCount > 0 ? Math.round(s.passedCount / s.examsCount * 100) : 0
      })).sort((a, b2) => b2.examsCount - a.examsCount);
      const levelBreakdown = Object.values(levelStats).map((l) => ({
        levelLabel: l.levelLabel,
        examsCount: l.examsCount,
        avgPercent: l.examsCount > 0 ? Math.round(l.totalPercent / l.examsCount) : 0,
        passRate: l.examsCount > 0 ? Math.round(l.passedCount / l.examsCount * 100) : 0
      }));
      const genderBreakdown = {
        maleCount,
        femaleCount,
        maleAvg: malePercents.length > 0 ? Math.round(malePercents.reduce((a, b2) => a + b2, 0) / malePercents.length) : 0,
        femaleAvg: femalePercents.length > 0 ? Math.round(femalePercents.reduce((a, b2) => a + b2, 0) / femalePercents.length) : 0,
        malePassRate: malePercents.length > 0 ? Math.round(malePassed / malePercents.length * 100) : 0,
        femalePassRate: femalePercents.length > 0 ? Math.round(femalePassed / femalePercents.length * 100) : 0,
        maleExams: malePercents.length,
        femaleExams: femalePercents.length
      };
      const recentResults = schoolResults.sort((a, b2) => (b2.createdAt || 0) - (a.createdAt || 0)).slice(0, 100).map((r) => ({
        ...r,
        gender: r.gender || studentGenderMap[String(r.userId)] || ""
      }));
      const { items: allSchools } = await db.list("schools", { limit: 1e3 });
      let schoolCategory = String(u.schoolCategory || "");
      if (!schoolCategory) {
        const matchedSchool = allSchools.find((sc) => matchesSchool(sc, schoolId, schoolCode, schoolName));
        if (matchedSchool) schoolCategory = String(matchedSchool.category || "");
      }
      return json({
        ok: true,
        category: schoolCategory,
        studentCount: students.length,
        teacherCount: teachers.length,
        totalExams,
        overallPassRate,
        overallAvg,
        genderBreakdown,
        subjectBreakdown,
        levelBreakdown,
        recentResults
      });
    }
  ],
  "POST /api/teacher/performance": [
    async (ctx) => {
      const b = ctx.body || {};
      const u = await getUserByToken(b.token);
      if (!u || !["teacher", "school_admin", "admin", "superadmin", "editor"].includes(u.role) && !isTeacherRecord(u) && !isSchoolAdminRecord(u)) {
        return error("Not authorised as teacher", 403);
      }
      const schoolId = String(u.schoolId || b.schoolId || "");
      const schoolCode = String(u.schoolCode || b.schoolCode || "");
      const schoolName = String(u.schoolName || b.schoolName || "");
      const assignedLevels = Array.isArray(u.assignedLevels) ? u.assignedLevels.map(String) : [];
      const assignedSubjects = Array.isArray(u.assignedSubjects) ? u.assignedSubjects.map(String) : [];
      const normLvls = assignedLevels.map((l) => l.toLowerCase().replace("basic ", "").trim());
      const normSubjs = assignedSubjects.map((s) => s.toLowerCase().trim());
      const { items: allUsers } = await db.list("users", { limit: 1e4 });
      const { items: allResults } = await db.list("results", { limit: 2e4 });
      const schoolStudents = allUsers.filter(
        (usr) => matchesSchool(usr, schoolId, schoolCode, schoolName) && (usr.role === "student" || usr.accountType === "student")
      );
      const myStudents = schoolStudents.filter((stud) => {
        if (normLvls.length === 0) return true;
        const gl = String(stud.gradeLevel ?? "").toLowerCase().trim();
        const glClean = gl.replace("basic ", "");
        const cs = String(stud.classSection ?? "").toLowerCase().trim();
        return normLvls.some((al) => al === gl || al === glClean || cs && al.includes(cs));
      });
      const myStudentIds = new Set(myStudents.map((s) => String(s.id)));
      const myStudentEmails = new Set(myStudents.map((s) => String(s.email || "").toLowerCase()).filter(Boolean));
      const teacherResults = allResults.filter((r) => {
        const isSchoolMatch = matchesSchool(r, schoolId, schoolCode, schoolName);
        const isMyStudent = r.userId && myStudentIds.has(String(r.userId)) || r.studentEmail && myStudentEmails.has(String(r.studentEmail).toLowerCase());
        if (!isMyStudent && !isSchoolMatch) return false;
        if (!isMyStudent && myStudents.length > 0) return false;
        if (normSubjs.length > 0) {
          const subName = String(r.subjectName || "").toLowerCase().trim();
          const subId = String(r.subjectId || "").toLowerCase().trim();
          const matchSub = normSubjs.some(
            (as) => as === subName || as === subId || subName.includes(as)
          );
          if (!matchSub) return false;
        }
        if (normLvls.length > 0) {
          const rLvl = String(r.level ?? "").toLowerCase().replace("basic ", "").trim();
          const matchLvl = normLvls.some((al) => al === rLvl || rLvl.includes(al)) || isMyStudent;
          if (!matchLvl) return false;
        }
        return true;
      });
      teacherResults.sort((a, b2) => (Number(b2.createdAt) || 0) - (Number(a.createdAt) || 0));
      const totalExams = teacherResults.length;
      const passedCount = teacherResults.filter((r) => r.passed || (Number(r.percent) || 0) >= 50).length;
      const overallPassRate = totalExams > 0 ? Math.round(passedCount / totalExams * 100) : 0;
      const overallAvg = totalExams > 0 ? Math.round(teacherResults.reduce((sum, r) => sum + (Number(r.percent) || 0), 0) / totalExams) : 0;
      const classMap = {};
      for (const r of teacherResults) {
        const cKey = r.classSection || (typeof r.level === "number" ? `Basic ${r.level}` : String(r.level || "General"));
        if (!classMap[cKey]) classMap[cKey] = { total: 0, sumPercent: 0, passed: 0 };
        classMap[cKey].total++;
        classMap[cKey].sumPercent += Number(r.percent) || 0;
        if (r.passed || (Number(r.percent) || 0) >= 50) classMap[cKey].passed++;
      }
      const classBreakdown = Object.entries(classMap).map(([classLabel, data]) => ({
        classLabel,
        examsCount: data.total,
        avgPercent: data.total > 0 ? Math.round(data.sumPercent / data.total) : 0,
        passRate: data.total > 0 ? Math.round(data.passed / data.total * 100) : 0
      }));
      const studentResultsMap = {};
      const studentSubjectScores = {};
      const topicStats = {};
      const questionMissMap = {};
      for (const tr of teacherResults) {
        const sKey = String(tr.userId || tr.studentName || "");
        if (!studentResultsMap[sKey]) studentResultsMap[sKey] = [];
        studentResultsMap[sKey].push(tr);
        const sub = String(tr.subjectName || "General");
        if (!studentSubjectScores[sKey]) studentSubjectScores[sKey] = {};
        if (!studentSubjectScores[sKey][sub]) studentSubjectScores[sKey][sub] = [];
        studentSubjectScores[sKey][sub].push(Number(tr.percent) || 0);
        if (Array.isArray(tr.details)) {
          for (const det of tr.details) {
            const topic = String(det.category || sub).trim() || sub;
            if (!topicStats[topic]) topicStats[topic] = { topic, total: 0, correct: 0 };
            topicStats[topic].total++;
            const isCor = !!(det.isCorrect || det.correct);
            if (isCor) {
              topicStats[topic].correct++;
            } else {
              const qId = String(det.id || det.text || "");
              if (!questionMissMap[qId]) {
                questionMissMap[qId] = {
                  text: det.text || "Diagnostic Question",
                  explanation: det.explanation || "",
                  missCount: 0
                };
              }
              questionMissMap[qId].missCount++;
            }
          }
        }
      }
      const studentRoster = myStudents.map((stud) => {
        const sKey = String(stud.id);
        const sAttempts = studentResultsMap[sKey] || studentResultsMap[stud.name] || [];
        const examsTaken = sAttempts.length;
        let avgScore = 0;
        let passRate = 0;
        const strengths = [];
        const weaknesses = [];
        if (examsTaken > 0) {
          const pcts = sAttempts.map((a) => Number(a.percent) || 0);
          avgScore = Math.round(pcts.reduce((a, b2) => a + b2, 0) / pcts.length);
          const passed = sAttempts.filter((a) => a.passed || (Number(a.percent) || 0) >= 50).length;
          passRate = Math.round(passed / examsTaken * 100);
          const subScores = studentSubjectScores[sKey] || studentSubjectScores[stud.name] || {};
          for (const [subName, scores] of Object.entries(subScores)) {
            const subAvg = Math.round(scores.reduce((a, b2) => a + b2, 0) / scores.length);
            if (subAvg >= 70) {
              strengths.push(`${subName} (${subAvg}%)`);
            } else if (subAvg < 50) {
              weaknesses.push(`${subName} (${subAvg}%)`);
            }
          }
        }
        return {
          ...publicUser(stud),
          examsTaken,
          avgScore,
          passRate,
          strengths,
          weaknesses,
          recentResults: sAttempts.slice(0, 5)
        };
      });
      const competencyDiagnostics = Object.values(topicStats).map((tStat) => {
        const accuracy = tStat.total > 0 ? Math.round(tStat.correct / tStat.total * 100) : 0;
        const status = accuracy >= 70 ? "strength" : accuracy < 50 ? "weakness" : "moderate";
        return {
          topic: tStat.topic,
          accuracy,
          totalQuestions: tStat.total,
          correctCount: tStat.correct,
          status
        };
      });
      competencyDiagnostics.sort((a, b2) => a.accuracy - b2.accuracy);
      const topMissedQuestions = Object.values(questionMissMap).sort((a, b2) => b2.missCount - a.missCount);
      return json({
        ok: true,
        teacher: publicUser(u),
        myStudentsCount: myStudents.length,
        totalExams,
        overallAvg,
        overallPassRate,
        classBreakdown,
        studentRoster,
        competencyDiagnostics,
        results: teacherResults.slice(0, 100),
        topMissedQuestions: topMissedQuestions.slice(0, 15)
      });
    }
  ],
  // ---------- Teacher Quiz Assignment Endpoints ----------
  "GET /api/teacher/questions/pool": [
    async (ctx) => {
      const level = String(ctx.query?.level || "").trim();
      const subjectParam = String(ctx.query?.subject || "").trim();
      if (!subjectParam) return error("Subject parameter required", 400);
      const { items: allSubs } = await db.list("subjects", { limit: 100 });
      const matchedSub = allSubs.find(
        (s) => s.id === subjectParam || String(s.name || "").toLowerCase() === subjectParam.toLowerCase()
      );
      const subId = matchedSub ? String(matchedSub.id) : subjectParam;
      const subName = matchedSub ? String(matchedSub.name) : subjectParam;
      const allQs = await allQuestions();
      const pool2 = allQs.filter((q2) => {
        const matchSub = q2.subjectId === subId || String(q2.subjectName || "").toLowerCase() === subName.toLowerCase();
        if (!matchSub) return false;
        if (!level || level === "all") return true;
        const qLvl = String(q2.level ?? "").toLowerCase().replace("basic ", "");
        const targetLvl = level.toLowerCase().replace("basic ", "");
        if (qLvl === targetLvl) return true;
        if (["7", "8", "9", "bece"].includes(targetLvl) && ["7", "8", "9", "bece"].includes(qLvl)) return true;
        if (["4", "5", "6"].includes(targetLvl) && ["4", "5", "6"].includes(qLvl)) return true;
        if (["shs 1", "shs 2", "shs 3", "wassce", "shs"].includes(targetLvl) && ["shs 1", "shs 2", "shs 3", "wassce", "shs"].includes(qLvl)) return true;
        return false;
      });
      return json({
        ok: true,
        totalAvailable: pool2.length,
        questions: pool2.map((q2) => ({
          id: String(q2.id),
          text: String(q2.text || ""),
          options: Array.isArray(q2.options) ? q2.options : [],
          correctIndex: typeof q2.correctIndex === "number" ? q2.correctIndex : Number(q2.correctIndex ?? 0),
          category: q2.category || void 0,
          year: q2.year || void 0,
          explanation: q2.explanation || void 0,
          level: q2.level || void 0,
          subjectId: q2.subjectId
        }))
      });
    }
  ],
  "POST /api/teacher/quiz/create": [
    async (ctx) => {
      const b = ctx.body || {};
      const u = await getUserByToken(b.token);
      if (!u || !["teacher", "school_admin", "admin", "superadmin", "editor"].includes(u.role) && !isTeacherRecord(u) && !isSchoolAdminRecord(u)) {
        return error("Teacher or school admin authorization required", 403);
      }
      const title = String(b.title || "").trim();
      const subjectName = String(b.subjectName || "").trim();
      const gradeLevel = String(b.gradeLevel || "").trim();
      const studentIds = Array.isArray(b.studentIds) ? b.studentIds.map(String).filter(Boolean) : [];
      const reqCount = Math.max(1, Number(b.questionCount) || 10);
      const timerSeconds = Math.max(0, Number(b.timerSeconds) || 60);
      const explicitQIds = Array.isArray(b.questionIds) ? b.questionIds.map(String).filter(Boolean) : [];
      if (!title) return error("Quiz title is required", 400);
      if (!subjectName) return error("Subject is required", 400);
      if (!gradeLevel) return error("Grade level is required", 400);
      if (studentIds.length === 0) return error("Please select at least one student to assign the quiz to", 400);
      const { items: allSubs } = await db.list("subjects", { limit: 100 });
      const matchedSub = allSubs.find(
        (s) => s.id === subjectName || String(s.name || "").toLowerCase() === subjectName.toLowerCase()
      );
      const subId = matchedSub ? String(matchedSub.id) : subjectName;
      const cleanSubName = matchedSub ? String(matchedSub.name) : subjectName;
      const allQs = await allQuestions();
      const pool2 = allQs.filter((q2) => {
        const matchSub = q2.subjectId === subId || String(q2.subjectName || "").toLowerCase() === cleanSubName.toLowerCase();
        if (!matchSub) return false;
        const qLvl = String(q2.level ?? "").toLowerCase().replace("basic ", "");
        const targetLvl = gradeLevel.toLowerCase().replace("basic ", "");
        if (qLvl === targetLvl) return true;
        if (["7", "8", "9", "bece"].includes(targetLvl) && ["7", "8", "9", "bece"].includes(qLvl)) return true;
        if (["4", "5", "6"].includes(targetLvl) && ["4", "5", "6"].includes(qLvl)) return true;
        if (["shs 1", "shs 2", "shs 3", "wassce", "shs"].includes(targetLvl) && ["shs 1", "shs 2", "shs 3", "wassce", "shs"].includes(qLvl)) return true;
        return false;
      });
      let chosenQIds = [];
      const customQuestions = Array.isArray(b.customQuestions) ? b.customQuestions : [];
      if (customQuestions.length > 0) {
        for (const cq of customQuestions) {
          const qText = String(cq.text || "").trim();
          if (!qText) continue;
          const qType = ["multiple_choice", "text", "file_upload"].includes(String(cq.type || "")) ? String(cq.type) : "multiple_choice";
          const qOpts = Array.isArray(cq.options) ? cq.options.map(String) : [];
          if (qType === "multiple_choice" && qOpts.filter((o) => o.trim() !== "").length < 2) continue;
          const qCorrect = typeof cq.correctIndex === "number" ? cq.correctIndex : 0;
          const qExpl = String(cq.explanation || "").trim();
          const qAccepted = String(cq.acceptedAnswer || "").trim();
          const qLongAnswer = Boolean(cq.longAnswer);
          const qAllowedFiles = String(cq.allowedFileTypes || "any").trim() || "any";
          const qImageUrl = cq.imageUrl ? String(cq.imageUrl) : void 0;
          const newQId = "q_custom_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
          const newQ = {
            id: newQId,
            type: qType,
            text: qText,
            imageUrl: qImageUrl,
            options: qType === "multiple_choice" ? qOpts : [],
            correctIndex: qType === "multiple_choice" ? qCorrect : 0,
            acceptedAnswer: qType === "text" ? qAccepted : "",
            longAnswer: qType === "text" ? qLongAnswer : false,
            allowedFileTypes: qType === "file_upload" ? qAllowedFiles : "any",
            explanation: qExpl,
            level: gradeLevel,
            subjectId: subId,
            subjectName: cleanSubName,
            createdBy: u.id,
            teacherName: u.name,
            isCustom: true,
            createdAt: Date.now()
          };
          await db.add("questions", [newQ]);
          chosenQIds.push(newQId);
        }
      } else {
        if (pool2.length === 0) {
          return error(`No questions found in question pool for ${cleanSubName} (${gradeLevel}).`, 400);
        }
        if (explicitQIds.length > 0) {
          const poolSet = new Set(pool2.map((q2) => String(q2.id)));
          chosenQIds = explicitQIds.filter((qid) => poolSet.has(qid));
        }
        if (chosenQIds.length === 0) {
          const { items: prevAssignments } = await db.list("quiz_assignments", { limit: 1e3 });
          const usedQSet = /* @__PURE__ */ new Set();
          for (const prevAsgn of prevAssignments) {
            if (String(prevAsgn.subjectId || "") === subId && Array.isArray(prevAsgn.questionIds)) {
              const sameScope = String(prevAsgn.teacherId || "") === String(u.id || "") || u.schoolId && String(prevAsgn.schoolId || "") === String(u.schoolId);
              if (sameScope) {
                for (const pqid of prevAsgn.questionIds) usedQSet.add(String(pqid));
              }
            }
          }
          if (studentIds.length > 0) {
            const { items: allUsersForSeen } = await db.list("users", { limit: 1e4 });
            const studSet = new Set(studentIds.map(String));
            for (const usr of allUsersForSeen) {
              if (studSet.has(String(usr.id)) && Array.isArray(usr.seenQuestionIds)) {
                for (const sqid of usr.seenQuestionIds) usedQSet.add(String(sqid));
              }
            }
          }
          const fresh = pool2.filter((q2) => !usedQSet.has(String(q2.id))).sort(() => Math.random() - 0.5);
          const reused = pool2.filter((q2) => usedQSet.has(String(q2.id))).sort(() => Math.random() - 0.5);
          chosenQIds = [...fresh, ...reused].slice(0, Math.min(reqCount, pool2.length)).map((q2) => String(q2.id));
        }
      }
      if (chosenQIds.length === 0) {
        return error("No questions available to assign.", 400);
      }
      const { items: allUsers } = await db.list("users", { limit: 1e4 });
      const assignedStudents = studentIds.map((sid) => {
        const st = allUsers.find((user) => String(user.id) === sid);
        return {
          id: sid,
          name: st ? String(st.name || "Student") : "Student",
          studentCode: st ? String(st.studentCode || "") : "",
          classSection: st ? String(st.classSection || "") : "",
          gradeLevel: st ? String(st.gradeLevel || gradeLevel) : gradeLevel
        };
      });
      const assignmentRecord = {
        id: "asgn_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7),
        schoolId: u.schoolId || "",
        schoolName: u.schoolName || "",
        teacherId: u.id,
        teacherName: u.name,
        title,
        subjectName: cleanSubName,
        subjectId: subId,
        gradeLevel,
        questionCount: chosenQIds.length,
        timerSeconds,
        questionIds: chosenQIds,
        assignedStudentIds: studentIds,
        assignedStudents,
        status: "active",
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      await db.add("quiz_assignments", [assignmentRecord]);
      return json({ ok: true, assignment: assignmentRecord });
    }
  ],
  "POST /api/teacher/quiz/list": [
    async (ctx) => {
      const b = ctx.body || {};
      const u = await getUserByToken(b.token);
      if (!u || !["teacher", "school_admin", "admin", "superadmin", "editor"].includes(u.role) && !isTeacherRecord(u) && !isSchoolAdminRecord(u)) {
        return error("Not authorised", 403);
      }
      const { items: rawAssignments } = await db.list("quiz_assignments", { limit: 1e3 });
      const myAssignments = rawAssignments.filter((a) => {
        if (u.role === "school_admin") {
          return String(a.schoolId || "") === String(u.schoolId || "");
        }
        return String(a.teacherId || "") === String(u.id) || u.schoolId && String(a.schoolId || "") === String(u.schoolId);
      });
      const { items: allResults } = await db.list("results", { limit: 2e4 });
      const enriched = myAssignments.map((asgn) => {
        const assignedList = Array.isArray(asgn.assignedStudents) ? asgn.assignedStudents : [];
        const assignedIds = new Set(Array.isArray(asgn.assignedStudentIds) ? asgn.assignedStudentIds : []);
        const studentStatuses = assignedList.map((st) => {
          const res = allResults.find((r) => {
            if (r.assignmentId && String(r.assignmentId) === String(asgn.id) && String(r.userId) === String(st.id)) {
              return true;
            }
            if (String(r.userId) === String(st.id) && String(r.subjectName).toLowerCase() === String(asgn.subjectName).toLowerCase() && Number(r.createdAt) >= Number(asgn.createdAt)) {
              return true;
            }
            return false;
          });
          return {
            studentId: st.id,
            name: st.name,
            studentCode: st.studentCode,
            classSection: st.classSection,
            status: res ? "Completed" : "Pending",
            score: res ? res.score : null,
            total: res ? res.total : null,
            percent: res ? res.percent : null,
            passed: res ? res.passed : null,
            completedAt: res ? res.createdAt : null
          };
        });
        const completedCount = studentStatuses.filter((s) => s.status === "Completed").length;
        return {
          ...asgn,
          totalAssigned: assignedIds.size || assignedList.length,
          completedCount,
          studentStatuses
        };
      });
      enriched.sort((a, b2) => (Number(b2.createdAt) || 0) - (Number(a.createdAt) || 0));
      return json({ ok: true, assignments: enriched });
    }
  ],
  "POST /api/teacher/quiz/delete": [
    async (ctx) => {
      const b = ctx.body || {};
      const u = await getUserByToken(b.token);
      if (!u || !["teacher", "school_admin", "admin", "superadmin", "editor"].includes(u.role) && !isTeacherRecord(u) && !isSchoolAdminRecord(u)) {
        return error("Not authorised", 403);
      }
      const asgnId = String(b.assignmentId || "");
      if (!asgnId) return error("Assignment ID required", 400);
      const { items } = await db.list("quiz_assignments", { limit: 1e3 });
      const item = items.find((a) => String(a.id) === asgnId);
      if (item) {
        await db.delete("quiz_assignments", item.id);
      }
      return json({ ok: true });
    }
  ],
  "POST /api/student/assigned-quizzes": [
    async (ctx) => {
      const b = ctx.body || {};
      const u = await getUserByToken(b.token);
      if (!u) return error("Student authorization required", 401);
      const { items: allAssignments } = await db.list("quiz_assignments", { limit: 1e3 });
      const { items: allResults } = await db.list("results", { limit: 2e4 });
      const myAssigned = allAssignments.filter((a) => {
        if (a.status && a.status !== "active") return false;
        const ids = Array.isArray(a.assignedStudentIds) ? a.assignedStudentIds : [];
        return ids.includes(String(u.id));
      });
      const list = myAssigned.map((asgn) => {
        const res = allResults.find((r) => {
          if (r.assignmentId && String(r.assignmentId) === String(asgn.id) && String(r.userId) === String(u.id)) {
            return true;
          }
          if (String(r.userId) === String(u.id) && String(r.subjectName).toLowerCase() === String(asgn.subjectName).toLowerCase() && Number(r.createdAt) >= Number(asgn.createdAt)) {
            return true;
          }
          return false;
        });
        return {
          id: asgn.id,
          title: asgn.title,
          subjectName: asgn.subjectName,
          subjectId: asgn.subjectId,
          gradeLevel: asgn.gradeLevel,
          questionCount: asgn.questionCount,
          timerSeconds: asgn.timerSeconds || 60,
          teacherName: asgn.teacherName,
          createdAt: asgn.createdAt,
          isCompleted: !!res,
          score: res ? res.score : null,
          total: res ? res.total : null,
          percent: res ? res.percent : null,
          passed: res ? res.passed : null
        };
      });
      return json({ ok: true, assignedQuizzes: list });
    }
  ],
  // ---------- ExamHub: Admin ----------
  "GET /api/admin/status": [
    async () => {
      const saved = await getAdminCode();
      return json({ configured: !!saved });
    }
  ],
  "POST /api/admin/setup": [
    async (ctx) => {
      const b = ctx.body || {};
      const passcode = String(b.passcode || "").trim();
      if (await getAdminCode()) return error("Admin passcode is already set", 409);
      if (passcode.length < 4) return error("Passcode must be at least 4 characters", 400);
      await db.add("settings", [{ key: "admin", passcode }]);
      return json({ ok: true }, 201);
    }
  ],
  "POST /api/admin/login": [
    async (ctx) => {
      const b = ctx.body || {};
      const pass = b.passcode;
      if (!await isEditor(pass)) return error("Incorrect passcode", 401);
      const role = await isSuperAdmin(pass) ? "superadmin" : await isAdmin(pass) ? "admin" : "editor";
      return json({ ok: true, role });
    }
  ],
  "POST /api/admin/subjects": [
    async (ctx) => {
      const b = ctx.body || {};
      if (!await isEditor(b.passcode)) return error("Not authorised", 401);
      const name2 = String(b.name || "").trim();
      if (!name2) return error("Subject name is required", 400);
      const reqCats = Array.isArray(b.categories) ? Array.from(new Set(b.categories.map((c) => String(c || "").trim()).filter(Boolean))) : b.category ? [String(b.category).trim()] : [];
      const { items } = await db.list("subjects", { limit: 100 });
      const existing = items.find((s) => String(s.name).toLowerCase() === name2.toLowerCase());
      if (existing) {
        if (reqCats.length > 0) {
          const curCats = Array.isArray(existing.categories) ? existing.categories : [];
          const merged = Array.from(/* @__PURE__ */ new Set([...curCats, ...reqCats]));
          const updated = await db.update("subjects", existing.id, { ...existing, categories: merged });
          return json({ id: existing.id, name: existing.name, categories: merged, ...updated || {} }, 200);
        }
        return json({ id: existing.id, name: existing.name, categories: existing.categories }, 200);
      }
      const record = { name: name2, ...reqCats.length > 0 ? { categories: reqCats } : {} };
      const [id] = await db.add("subjects", [record]);
      if (!id) return error("Failed to add subject", 500);
      return json({ id, name: name2, ...reqCats.length > 0 ? { categories: reqCats } : {} }, 201);
    }
  ],
  "POST /api/admin/subjects/:id/categories": [
    async (ctx) => {
      const b = ctx.body || {};
      if (!await isEditor(b.passcode)) return error("Not authorised", 401);
      const cats = Array.isArray(b.categories) ? Array.from(new Set(b.categories.map((c) => String(c || "").trim()).filter(Boolean))) : [];
      const { items } = await db.list("subjects", { limit: 200 });
      const existing = items.find((s) => s.id === ctx.params.id);
      if (!existing) return error("Subject not found", 404);
      const updated = await db.update("subjects", existing.id, { ...existing, categories: cats });
      return json({ ok: true, subject: updated || { ...existing, categories: cats } });
    }
  ],
  "POST /api/admin/subjects/:id/delete": [
    async (ctx) => {
      const b = ctx.body || {};
      if (!await isAdmin(b.passcode)) return error("Not authorised", 401);
      const id = ctx.params.id;
      const qs = (await allQuestions()).filter((q2) => q2.subjectId === id);
      if (qs.length > 0) await db.delete("questions", qs.map((q2) => q2.id));
      await db.delete("subjects", [id]);
      return json({ deleted: true, questionsRemoved: qs.length });
    }
  ],
  "POST /api/admin/questions/list": [
    async (ctx) => {
      const b = ctx.body || {};
      if (!await isEditor(b.passcode)) return error("Not authorised", 401);
      await ensureGesPromoRankSeed();
      const qs = (await allQuestions()).map((q2) => ({
        ...q2,
        options: Array.isArray(q2.options) ? q2.options.map(String) : []
      }));
      return json({ questions: qs });
    }
  ],
  "POST /api/admin/questions": [
    async (ctx) => {
      const b = ctx.body || {};
      if (!await isEditor(b.passcode)) return error("Not authorised", 401);
      const subjectId = String(b.subjectId || "");
      const level = normLevel(b.level);
      const text = String(b.text || "").trim();
      const options = Array.isArray(b.options) ? b.options.map((o) => String(o || "").trim()) : [];
      const correctIndex = Number(b.correctIndex);
      const explanation = String(b.explanation || "").trim();
      const year = String(b.year || "").trim();
      const category = String(b.category || "").trim();
      const passage = String(b.passage || "").trim();
      const passageTitle = String(b.passageTitle || "").trim();
      const passageType = String(b.passageType || "").trim();
      if (level === null) return error("Choose Basic 4 to Basic 9, or an exam section", 400);
      if (!text) return error("Question text is required", 400);
      if (options.length !== 4 || options.some((o) => !o)) return error("Provide all four answer options", 400);
      if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex > 3) {
        return error("Choose the correct answer", 400);
      }
      const { items: subjects } = await db.list("subjects", { limit: 100 });
      const validTarget = subjects.some((s) => s.id === subjectId) || PROMOTION_RANK_ITEMS.some((r) => r.id === subjectId);
      if (!validTarget) return error("Choose a valid subject or promotion rank", 400);
      const record = {
        subjectId,
        level,
        text,
        options,
        correctIndex,
        explanation,
        ...year ? { year } : {},
        ...category ? { category } : {},
        ...passage ? { passage } : {},
        ...passageTitle ? { passageTitle } : {},
        ...passageType ? { passageType } : {},
        createdAt: Date.now()
      };
      const [id] = await db.add("questions", [record]);
      if (!id) return error("Failed to add question", 500);
      return json({ id, ...record }, 201);
    }
  ],
  "POST /api/admin/questions/bulk": [
    async (ctx) => {
      const b = ctx.body || {};
      if (!await isEditor(b.passcode)) return error("Not authorised", 401);
      const defaultSubjectId = String(b.subjectId || "").trim();
      const defaultLevel = normLevel(b.level);
      const { items: subjects } = await db.list("subjects", { limit: 100 });
      const isValidSubjectOrRank = (id) => subjects.some((s) => s.id === id) || PROMOTION_RANK_ITEMS.some((r) => r.id === id);
      const parsedItems = parseBulkQuestionsPayload(b);
      if (parsedItems.length === 0) {
        return error(
          "No valid questions found in the uploaded file. Please make sure each question has question text, 4 answer options (A\u2013D), and a correct answer (A, B, C, or D).",
          400
        );
      }
      const existingQuestions = await allQuestions();
      const existingByKey = /* @__PURE__ */ new Map();
      for (const eq of existingQuestions) {
        const k = `${eq.subjectId}|${eq.level}|${String(eq.text || "").trim().toLowerCase().replace(/\s+/g, " ")}`;
        existingByKey.set(k, eq);
      }
      const now = Date.now();
      const records = [];
      let updatedExisting = 0;
      let skippedDuplicateOptions = 0;
      let skippedDuplicateQuestions = 0;
      for (let i = 0; i < parsedItems.length; i++) {
        const item = parsedItems[i];
        const targetSubjectId = item.subjectId && isValidSubjectOrRank(item.subjectId) ? item.subjectId : defaultSubjectId;
        const targetLevel = item.level !== void 0 && item.level !== null ? item.level : defaultLevel;
        if (!targetSubjectId || !isValidSubjectOrRank(targetSubjectId)) {
          return error("Choose a valid subject or promotion rank before uploading.", 400);
        }
        if (targetLevel === null) {
          return error("Choose a valid class level or exam section before uploading.", 400);
        }
        const rawOpts = Array.isArray(item.options) ? item.options.map((o) => String(o).trim()) : [];
        while (rawOpts.length < 4) rawOpts.push("");
        const cleanOpts = rawOpts.slice(0, 4);
        const lowerOpts = cleanOpts.map((o) => o.toLowerCase());
        if (cleanOpts.some((o) => !o) || new Set(lowerOpts).size < 4) {
          skippedDuplicateOptions++;
          continue;
        }
        const dupKey = `${targetSubjectId}|${targetLevel}|${item.text.trim().toLowerCase().replace(/\s+/g, " ")}`;
        const existingMatch = existingByKey.get(dupKey);
        if (existingMatch) {
          if ((item.passage || item.passageTitle) && existingMatch.id) {
            await db.update("questions", String(existingMatch.id), {
              ...item.passage ? { passage: item.passage } : {},
              ...item.passageTitle ? { passageTitle: item.passageTitle } : {},
              ...item.passageType ? { passageType: item.passageType } : {},
              updatedAt: Date.now()
            });
            updatedExisting++;
          } else {
            skippedDuplicateQuestions++;
          }
          continue;
        }
        existingByKey.set(dupKey, { id: "" });
        records.push({
          subjectId: targetSubjectId,
          level: targetLevel,
          text: item.text,
          options: cleanOpts,
          correctIndex: Math.max(0, Math.min(3, Number(item.correctIndex) || 0)),
          explanation: item.explanation || "",
          ...item.year ? { year: item.year } : {},
          ...item.category ? { category: item.category } : {},
          ...item.rank ? { rank: item.rank } : {},
          ...item.passage ? { passage: item.passage } : {},
          ...item.passageTitle ? { passageTitle: item.passageTitle } : {},
          ...item.passageType ? { passageType: item.passageType } : {},
          createdAt: now + i
        });
      }
      const ids = records.length > 0 ? await db.add("questions", records) : [];
      return json(
        {
          imported: ids.length,
          updated: updatedExisting,
          skippedDuplicateOptions,
          skippedDuplicateQuestions,
          questions: records.map((r, i) => ({ id: ids[i], ...r }))
        },
        201
      );
    }
  ],
  "POST /api/admin/questions/:id/update": [
    async (ctx) => {
      const b = ctx.body || {};
      if (!await isEditor(b.passcode)) return error("Not authorised", 401);
      const id = ctx.params.id;
      const subjectId = String(b.subjectId || "");
      const level = normLevel(b.level);
      const text = String(b.text || "").trim();
      const options = Array.isArray(b.options) ? b.options.map((o) => String(o || "").trim()) : [];
      const correctIndex = Number(b.correctIndex);
      const explanation = String(b.explanation || "").trim();
      const year = String(b.year || "").trim();
      const category = String(b.category || "").trim();
      const passage = b.passage !== void 0 ? String(b.passage || "").trim() : void 0;
      const passageTitle = b.passageTitle !== void 0 ? String(b.passageTitle || "").trim() : void 0;
      const passageType = b.passageType !== void 0 ? String(b.passageType || "").trim() : void 0;
      if (level === null) return error("Choose Basic 4 to Basic 9, or an exam section", 400);
      if (!text) return error("Question text is required", 400);
      if (options.length !== 4 || options.some((o) => !o)) return error("Provide all four answer options", 400);
      if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex > 3) {
        return error("Choose the correct answer", 400);
      }
      const { items: subjects } = await db.list("subjects", { limit: 1e3 });
      const validTarget = subjects.some((s) => s.id === subjectId || s.name?.toLowerCase() === subjectId.toLowerCase()) || PROMOTION_RANK_ITEMS.some((r) => r.id === subjectId);
      if (!validTarget) return error("Choose a valid subject or promotion rank", 400);
      const rank = b.rank ? String(b.rank).trim() : level === "GES-PROMO" ? resolvePromotionRankId(subjectId) : void 0;
      const updated = await db.update("questions", id, {
        subjectId,
        level,
        text,
        options,
        correctIndex,
        explanation,
        year,
        category,
        rank,
        ...passage !== void 0 ? { passage } : {},
        ...passageTitle !== void 0 ? { passageTitle } : {},
        ...passageType !== void 0 ? { passageType } : {},
        updatedAt: Date.now()
      });
      if (!updated) return error("Question not found", 404);
      return json({ ok: true, question: updated });
    }
  ],
  "POST /api/admin/questions/bulk-delete": [
    async (ctx) => {
      const b = ctx.body || {};
      if (!await isEditor(b.passcode)) return error("Not authorised", 401);
      const rawIds = Array.isArray(b.ids) ? b.ids : [];
      const ids = Array.from(new Set(rawIds.map((id) => String(id || "").trim()).filter(Boolean)));
      if (ids.length === 0) return error("Select at least one question to delete", 400);
      await db.delete("questions", ids);
      return json({ ok: true, deleted: true, deletedCount: ids.length });
    }
  ],
  "POST /api/admin/questions/:id/delete": [
    async (ctx) => {
      const b = ctx.body || {};
      if (!await isEditor(b.passcode)) return error("Not authorised", 401);
      await db.delete("questions", [ctx.params.id]);
      return json({ deleted: true });
    }
  ],
  "POST /api/admin/results": [
    async (ctx) => {
      const b = ctx.body || {};
      if (!await isAdmin(b.passcode)) return error("Not authorised", 401);
      const { items } = await db.list("results", { limit: 500 });
      const results = [...items].sort((a, c) => (c.createdAt || 0) - (a.createdAt || 0));
      return json({ results });
    }
  ],
  "POST /api/admin/candidates": [
    async (ctx) => {
      const b = ctx.body || {};
      if (!await isAdmin(b.passcode)) return error("Not authorised", 401);
      const { items: rawUsers } = await db.list("users", { limit: 1e5 });
      const { items: rawResults } = await db.list("results", { limit: 1e5 });
      const allCandidateUsers = [...rawUsers];
      const seenEmails = new Set(
        rawUsers.map((u) => String(u.email || "").trim().toLowerCase()).filter(Boolean)
      );
      const seenUserIds = new Set(
        rawUsers.map((u) => String(u.id || "").trim().toLowerCase()).filter(Boolean)
      );
      for (const r of rawResults) {
        const rEmail = String(r.studentEmail || "").trim().toLowerCase();
        const rUserId = String(r.userId || "").trim().toLowerCase();
        if (rEmail && !seenEmails.has(rEmail)) {
          seenEmails.add(rEmail);
          if (rUserId) seenUserIds.add(rUserId);
          allCandidateUsers.push({
            id: r.userId || `candidate-res-${r.id || crypto10.randomUUID()}`,
            name: r.studentName || r.studentEmail || "Candidate",
            email: r.studentEmail || "",
            accountType: r.level === "GES-PROMO" ? "ges-promo" : "student",
            gradeLevel: r.level === "GES-PROMO" ? "GES-PROMO" : r.level,
            schoolName: r.schoolName || "",
            region: "",
            promotionRank: r.level === "GES-PROMO" ? r.subjectName : "",
            createdAt: r.createdAt || Date.now()
          });
        } else if (!rEmail && rUserId && !seenUserIds.has(rUserId)) {
          seenUserIds.add(rUserId);
          allCandidateUsers.push({
            id: r.userId,
            name: r.studentName || "Candidate",
            email: "",
            accountType: r.level === "GES-PROMO" ? "ges-promo" : "student",
            gradeLevel: r.level === "GES-PROMO" ? "GES-PROMO" : r.level,
            schoolName: r.schoolName || "",
            region: "",
            promotionRank: r.level === "GES-PROMO" ? r.subjectName : "",
            createdAt: r.createdAt || Date.now()
          });
        }
      }
      const candidates = allCandidateUsers.map((u) => {
        const uEmail = String(u.email || "").trim().toLowerCase();
        const uId = String(u.id || "").trim();
        const userResults = rawResults.filter(
          (r) => uId && r.userId && String(r.userId).trim() === uId || uEmail && r.studentEmail && String(r.studentEmail).trim().toLowerCase() === uEmail
        );
        const sortedResults = [...userResults].sort((a, c) => (c.createdAt || 0) - (a.createdAt || 0));
        const examsTaken = sortedResults.length;
        const totalScore = sortedResults.reduce((acc, r) => acc + (Number(r.percent) || 0), 0);
        const avgPercent = examsTaken > 0 ? Math.round(totalScore / examsTaken) : 0;
        const bestPercent = examsTaken > 0 ? Math.max(...sortedResults.map((r) => Number(r.percent) || 0)) : 0;
        const lastExamAt = sortedResults[0]?.createdAt || null;
        const lastSubject = sortedResults[0]?.subjectName || null;
        let performanceStatus = "Pending";
        if (examsTaken > 0) {
          if (avgPercent >= 75) performanceStatus = "Distinction";
          else if (avgPercent >= 50) performanceStatus = "Pass";
          else performanceStatus = "Remedial";
        }
        return {
          id: u.id,
          name: u.name,
          email: u.email,
          adminRole: isSuperAdminEmail(u.email) ? "superadmin" : u.adminRole || (["admin", "editor"].includes(u.role) ? u.role : null),
          isSuperAdmin: isSuperAdminEmail(u.email),
          accountType: u.accountType,
          gradeLevel: u.gradeLevel,
          region: u.region || "",
          promotionRank: u.promotionRank || "",
          schoolName: u.schoolName || "",
          registeredAt: u.createdAt || 0,
          examsTaken,
          avgPercent,
          bestPercent,
          lastExamAt,
          lastSubject,
          performanceStatus,
          recentResults: sortedResults.slice(0, 10).map((r) => ({
            id: r.id,
            subjectName: r.subjectName,
            level: r.level,
            score: r.score,
            total: r.total,
            percent: r.percent,
            createdAt: r.createdAt
          }))
        };
      }).sort((a, b2) => (b2.lastExamAt || b2.registeredAt || 0) - (a.lastExamAt || a.registeredAt || 0));
      const totalExams = rawResults.length;
      const totalPass = rawResults.filter((r) => (Number(r.percent) || 0) >= 50).length;
      const totalDistinction = rawResults.filter((r) => (Number(r.percent) || 0) >= 75).length;
      const overallAverage = totalExams > 0 ? Math.round(rawResults.reduce((acc, r) => acc + (Number(r.percent) || 0), 0) / totalExams) : 0;
      const passRate = totalExams > 0 ? Math.round(totalPass / totalExams * 100) : 0;
      const distinctionRate = totalExams > 0 ? Math.round(totalDistinction / totalExams * 100) : 0;
      return json({
        candidates,
        totalCandidates: candidates.length,
        totalExams,
        overallAverage,
        passRate,
        distinctionRate
      });
    }
  ],
  "POST /api/admin/scan-server": [
    async (ctx) => {
      const b = ctx.body || {};
      if (!await isAdmin(b.passcode)) return error("Not authorised", 401);
      const dataDir = path4.resolve(process.cwd(), "data");
      const searchDirs = [path4.join(dataDir, "backups"), dataDir];
      const foundFiles = [];
      for (const dir of searchDirs) {
        if (!fs6.existsSync(dir)) continue;
        for (const f of fs6.readdirSync(dir)) {
          if (!f.endsWith(".json") && !f.endsWith(".bak")) continue;
          const fullPath = path4.join(dir, f);
          try {
            const stat = fs6.statSync(fullPath);
            if (!stat.isFile()) continue;
            const parsed = JSON.parse(fs6.readFileSync(fullPath, "utf-8"));
            foundFiles.push({
              path: fullPath,
              file: f,
              size: stat.size,
              modifiedAt: stat.mtimeMs,
              isDbShape: Boolean(parsed && (parsed.users || parsed.results || parsed.questions)),
              usersCount: Array.isArray(parsed?.users) ? parsed.users.length : 0,
              resultsCount: Array.isArray(parsed?.results) ? parsed.results.length : 0,
              questionsCount: Array.isArray(parsed?.questions) ? parsed.questions.length : 0,
              schoolsCount: Array.isArray(parsed?.schools) ? parsed.schools.length : 0
            });
          } catch {
          }
        }
      }
      const [{ items: u }, { items: r }, { items: q2 }, { items: s }, { items: sc }] = await Promise.all([
        db.list("users", { limit: 1e5 }),
        db.list("results", { limit: 1e5 }),
        db.list("questions", { limit: 1e5 }),
        db.list("subjects", { limit: 1e3 }),
        db.list("schools", { limit: 5e3 })
      ]);
      return json({
        ok: true,
        scannedDirectories: searchDirs,
        foundFiles: foundFiles.sort((a, c) => (c.modifiedAt || 0) - (a.modifiedAt || 0)),
        currentCounts: { users: u.length, results: r.length, questions: q2.length, subjects: s.length, schools: sc.length }
      });
    }
  ],
  "POST /api/admin/export-backup": [
    async (ctx) => {
      const b = ctx.body || {};
      if (!await isAdmin(b.passcode)) return error("Not authorised", 401);
      const dataDir = path4.resolve(process.cwd(), "data");
      const dbPath = path4.join(dataDir, "db.json");
      const backup = fs6.existsSync(dbPath) ? JSON.parse(fs6.readFileSync(dbPath, "utf-8")) : {};
      return json({ ok: true, exportedAt: Date.now(), backup });
    }
  ],
  "POST /api/admin/create-backup": [
    async (ctx) => {
      const b = ctx.body || {};
      if (!await isAdmin(b.passcode)) return error("Not authorised", 401);
      const dataDir = path4.resolve(process.cwd(), "data");
      const dbPath = path4.join(dataDir, "db.json");
      const backupDir = path4.join(dataDir, "backups");
      if (!fs6.existsSync(backupDir)) fs6.mkdirSync(backupDir, { recursive: true });
      const stamp = (/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-").slice(0, 19);
      const fileName = `manual-backup-${stamp}.json`;
      if (fs6.existsSync(dbPath)) {
        fs6.copyFileSync(dbPath, path4.join(backupDir, fileName));
      }
      return json({ ok: true, file: fileName });
    }
  ],
  "POST /api/admin/recover-backups": [
    async (ctx) => {
      const b = ctx.body || {};
      if (!await isAdmin(b.passcode)) return error("Not authorised", 401);
      const sources = [];
      if (b.backupData && typeof b.backupData === "object") {
        sources.push({ label: "Uploaded Backup JSON", data: b.backupData });
      } else {
        const dataDir = path4.resolve(process.cwd(), "data");
        for (const dir of [path4.join(dataDir, "backups"), dataDir]) {
          if (!fs6.existsSync(dir)) continue;
          for (const f of fs6.readdirSync(dir)) {
            if (f === "db.json" || !f.endsWith(".json") && !f.endsWith(".bak")) continue;
            try {
              const parsed = JSON.parse(fs6.readFileSync(path4.join(dir, f), "utf-8"));
              if (parsed && typeof parsed === "object") sources.push({ label: f, data: parsed });
            } catch {
            }
          }
        }
      }
      const recovered = { users: 0, results: 0, questions: 0, subjects: 0, schools: 0, other: 0 };
      const usedSources = Array.from(new Set(sources.map((s2) => s2.label)));
      const { items: existingUsers } = await db.list("users", { limit: 1e5 });
      const seenUserIds = new Set(existingUsers.map((u2) => String(u2.id || "")));
      const seenEmails = new Set(existingUsers.map((u2) => String(u2.email || "").trim().toLowerCase()).filter(Boolean));
      const newUsers = [];
      for (const src of sources) {
        for (const u2 of Array.isArray(src.data?.users) ? src.data.users : []) {
          const uid = String(u2?.id || "");
          const em = String(u2?.email || "").trim().toLowerCase();
          if (uid && seenUserIds.has(uid) || em && seenEmails.has(em)) continue;
          if (uid) seenUserIds.add(uid);
          if (em) seenEmails.add(em);
          newUsers.push(u2);
        }
      }
      if (newUsers.length > 0) {
        await db.add("users", newUsers);
        recovered.users = newUsers.length;
      }
      const mergeCollection = async (col) => {
        const { items: existing } = await db.list(col, { limit: 1e5 });
        const seen = new Set(existing.map((x) => String(x.id || "")));
        const toAdd = [];
        for (const src of sources) {
          for (const item of Array.isArray(src.data?.[col]) ? src.data[col] : []) {
            const id = String(item?.id || "");
            if (id && seen.has(id)) continue;
            if (id) seen.add(id);
            toAdd.push(item);
          }
        }
        if (toAdd.length > 0) await db.add(col, toAdd);
        return toAdd.length;
      };
      recovered.results = await mergeCollection("results");
      recovered.questions = await mergeCollection("questions");
      recovered.subjects = await mergeCollection("subjects");
      recovered.schools = await mergeCollection("schools");
      const totalRecovered = Object.values(recovered).reduce((a, c) => a + c, 0);
      const [{ items: u }, { items: r }, { items: q2 }, { items: s }, { items: sc }] = await Promise.all([
        db.list("users", { limit: 1e5 }),
        db.list("results", { limit: 1e5 }),
        db.list("questions", { limit: 1e5 }),
        db.list("subjects", { limit: 1e3 }),
        db.list("schools", { limit: 5e3 })
      ]);
      return json({
        ok: true,
        sourcesScanned: usedSources,
        recovered,
        totalRecovered,
        currentCounts: { users: u.length, results: r.length, questions: q2.length, subjects: s.length, schools: sc.length }
      });
    }
  ],
  "POST /api/admin/roles/list": [
    async (ctx) => {
      const b = ctx.body || {};
      if (!await isAdmin(b.passcode)) return error("Not authorised", 401);
      const { items: rawUsers } = await db.list("users", { limit: 1e3 });
      const adminsList = [];
      let hasMark = false;
      for (const u of rawUsers) {
        const em = String(u.email || "").trim().toLowerCase();
        const isMark = isSuperAdminEmail(em);
        const role = isMark ? "superadmin" : u.adminRole || u.role;
        if (isMark) {
          hasMark = true;
          adminsList.push({
            id: u.id,
            name: u.name || "Mark Anibrika",
            email: u.email,
            role: "superadmin",
            isPrimarySuperAdmin: true,
            createdAt: u.createdAt || null,
            promotionRank: u.promotionRank || ""
          });
        } else if (["admin", "editor", "superadmin"].includes(role)) {
          adminsList.push({
            id: u.id,
            name: u.name,
            email: u.email,
            role,
            isPrimarySuperAdmin: false,
            createdAt: u.createdAt || null,
            promotionRank: u.promotionRank || ""
          });
        }
      }
      if (!hasMark) {
        adminsList.push({
          id: "1eb911c4-ea55-4317-82a8-081a2c971668",
          name: "Mark Anibrika",
          email: "anibrikamark@gmail.com",
          role: "superadmin",
          isPrimarySuperAdmin: true,
          createdAt: 1792321771016,
          promotionRank: "Deputy Director (DD)"
        });
      }
      return json({ ok: true, admins: adminsList, superAdminEmail: "anibrikamark@gmail.com" });
    }
  ],
  "POST /api/admin/roles/promote": [
    async (ctx) => {
      const b = ctx.body || {};
      if (!await isSuperAdmin(b.passcode)) {
        return error("Only Super Admin (Mark Anibrika) can promote or demote quiz admins and editors.", 403);
      }
      const targetEmail = String(b.targetEmail || "").trim().toLowerCase();
      const targetUserId = String(b.targetUserId || "").trim();
      const newRole = String(b.newRole || "admin").trim().toLowerCase();
      if (!["admin", "editor", "candidate"].includes(newRole)) {
        return error("Role must be admin, editor, or candidate", 400);
      }
      if (targetEmail === "anibrikamark@gmail.com") {
        return error("Mark Anibrika is the primary Super Admin and cannot have his role altered.", 400);
      }
      const { items: users } = await db.list("users", { limit: 1e3 });
      const target = users.find(
        (u) => targetUserId && String(u.id) === targetUserId || targetEmail && String(u.email || "").trim().toLowerCase() === targetEmail
      );
      if (!target) return error("Candidate not found with provided ID or email", 404);
      if (isSuperAdminEmail(target.email)) {
        return error("Mark Anibrika is the primary Super Admin and cannot have his role altered.", 400);
      }
      const isTeacher = isTeacherRecord(target);
      const updateData = {
        updatedAt: Date.now()
      };
      if (newRole === "candidate") {
        updateData.adminRole = null;
        if (isTeacher) {
          updateData.role = "teacher";
          updateData.accountType = "teacher";
          updateData.isTeacher = true;
        } else {
          updateData.role = target.accountType === "ges-promo" ? "ges-promo" : "student";
        }
      } else {
        updateData.adminRole = newRole;
        if (isTeacher) {
          updateData.role = "teacher";
          updateData.accountType = "teacher";
          updateData.isTeacher = true;
        } else {
          updateData.role = newRole;
        }
      }
      await db.update("users", target.id, updateData);
      const updated = { ...target, ...updateData };
      return json({
        ok: true,
        user: publicUser(updated),
        message: newRole === "candidate" ? `Removed admin privileges from ${target.name}.` : `Successfully assigned ${target.name} as ${newRole === "admin" ? "Quiz Admin" : "Quiz Editor"}!`
      });
    }
  ],
  "POST /api/admin/roles/create": [
    async (ctx) => {
      const b = ctx.body || {};
      if (!await isSuperAdmin(b.passcode)) {
        return error("Only Super Admin (Mark Anibrika) can create new Admins or Editors.", 403);
      }
      const name2 = String(b.name || "").trim();
      const email = String(b.email || "").trim().toLowerCase();
      const password = String(b.password || "");
      const role = String(b.role || "admin").trim().toLowerCase();
      if (!name2) return error("Full name is required", 400);
      if (!email.includes("@")) return error("Valid email address is required", 400);
      if (password.length < 6) return error("Password must be at least 6 characters", 400);
      if (!["admin", "editor"].includes(role)) return error("Role must be admin or editor", 400);
      const { items: users } = await db.list("users", { limit: 1e3 });
      if (users.some((u) => String(u.email || "").trim().toLowerCase() === email)) {
        return error("An account with this email already exists. You can promote this existing user instead.", 409);
      }
      const passwordHash = hashPassword(password);
      const newUser = {
        name: name2,
        email,
        role,
        adminRole: role,
        accountType: "admin",
        schoolName: "Codecastic Administration",
        gradeLevel: 4,
        passwordPlain: password,
        passwordHash,
        createdAt: Date.now()
      };
      const created = await db.add("users", [newUser]);
      const createdRecord = created && created[0] ? created[0] : newUser;
      return json(
        {
          ok: true,
          user: publicUser(createdRecord),
          message: `Successfully created ${role === "admin" ? "Quiz Admin" : "Quiz Editor"} account for ${name2}!`
        },
        201
      );
    }
  ],
  "POST /api/admin/roles/revoke": [
    async (ctx) => {
      const b = ctx.body || {};
      if (!await isSuperAdmin(b.passcode)) {
        return error("Only Super Admin (Mark Anibrika) can revoke admin roles.", 403);
      }
      const targetUserId = String(b.targetUserId || "").trim();
      const targetEmail = String(b.targetEmail || "").trim().toLowerCase();
      if (targetEmail === "anibrikamark@gmail.com") {
        return error("Mark Anibrika is the primary Super Admin and cannot be revoked.", 400);
      }
      const { items: users } = await db.list("users", { limit: 1e3 });
      const target = users.find(
        (u) => targetUserId && String(u.id) === targetUserId || targetEmail && String(u.email || "").trim().toLowerCase() === targetEmail
      );
      if (!target) return error("User not found", 404);
      if (isSuperAdminEmail(target.email)) {
        return error("Mark Anibrika is the primary Super Admin and cannot be revoked.", 400);
      }
      const isTeacher = isTeacherRecord(target);
      await db.update("users", target.id, {
        adminRole: null,
        role: isTeacher ? "teacher" : target.accountType === "ges-promo" ? "ges-promo" : "student",
        ...isTeacher ? { accountType: "teacher", isTeacher: true } : {},
        updatedAt: Date.now()
      });
      return json({ ok: true, message: "Admin privileges revoked successfully." });
    }
  ],
  "POST /api/admin/messages": [
    async (ctx) => {
      const b = ctx.body || {};
      if (!await isAdmin(b.passcode)) return error("Not authorised", 401);
      const { items } = await db.list("messages", { limit: 1e3 });
      const messages = [...items].sort((a, c) => (c.createdAt || 0) - (a.createdAt || 0));
      const isMariaDb = await db.isMariaDbActive();
      return json({ messages, isMariaDb });
    }
  ],
  "POST /api/admin/messages/:id/delete": [
    async (ctx) => {
      const b = ctx.body || {};
      if (!await isAdmin(b.passcode)) return error("Not authorised", 401);
      await db.delete("messages", [ctx.params.id]);
      return json({ ok: true });
    }
  ],
  "POST /api/admin/messages/:id/reply": [
    async (ctx) => {
      const b = ctx.body || {};
      if (!await isAdmin(b.passcode)) return error("Not authorised", 401);
      const replyMessage = String(b.replyMessage || "").trim();
      if (!replyMessage) return error("Enter your reply message", 400);
      const { items } = await db.list("messages");
      const msg = items.find((m) => m.id === ctx.params.id);
      if (!msg) return error("Message not found", 404);
      try {
        await sendDirectReply({
          to: msg.email,
          toName: msg.name,
          subject: msg.topic || "Inquiry on Codecastic GH",
          replyMessage,
          originalMessage: msg.message
        });
        const now = Date.now();
        await db.update("messages", msg.id, {
          repliedAt: now,
          replyCount: (Number(msg.replyCount) || 0) + 1,
          lastReply: replyMessage
        });
        return json({ ok: true, repliedAt: now });
      } catch (e) {
        return error(e?.message || "Could not send reply email", 500);
      }
    }
  ],
  // ---------- Gemini AI Integration Endpoints ----------
  "GET /api/admin/ai-settings": [
    async (ctx) => {
      const code = ctx.query?.passcode || "";
      if (!await isAdmin(code)) return error("Not authorised", 401);
      const { items } = await db.list("settings", { limit: 50 });
      const doc = items.find((i) => i.key === "ai_config");
      const apiKey = String(doc?.apiKey || process.env.GEMINI_API_KEY || process.env.AI_API_KEY || "").trim();
      const enabled = doc?.enabled !== false;
      const model = String(doc?.model || "gemini-1.5-flash");
      let maskedKey = "";
      if (apiKey) {
        const len = apiKey.length;
        maskedKey = apiKey.slice(0, 6) + "*".repeat(Math.max(4, len - 10)) + apiKey.slice(-4);
      }
      return json({
        configured: !!apiKey,
        enabled,
        maskedKey,
        model
      });
    }
  ],
  "POST /api/schoolhub/parent/examhub-performance": [
    async (ctx) => {
      const b = ctx.body || {};
      const u = await getUserByToken(b.token);
      if (!u) return error("Not authorised", 401);
      const { items: allUsers } = await db.list("users", { limit: 1e4 });
      const { items: allResults } = await db.list("results", { limit: 1e4 });
      const linkedIds = Array.isArray(u.linkedStudentIds) ? u.linkedStudentIds.map(String) : [];
      const parentEmail = String(u.email || "").trim().toLowerCase();
      const children = allUsers.filter((ch) => {
        if (linkedIds.includes(String(ch.id))) return true;
        if (parentEmail && String(ch.guardianEmail || "").trim().toLowerCase() === parentEmail) return true;
        return false;
      });
      const wards = children.map((ch) => {
        const chId = String(ch.id);
        const chEmail = String(ch.email || "").trim().toLowerCase();
        const chName = String(ch.name || "").trim().toLowerCase();
        const wardResults = allResults.filter((r) => {
          if (String(r.userId || "") === chId) return true;
          if (chEmail && String(r.studentEmail || "").trim().toLowerCase() === chEmail) return true;
          if (chName && String(r.studentName || "").trim().toLowerCase() === chName) return true;
          return false;
        }).sort((a, c) => Number(c.createdAt || 0) - Number(a.createdAt || 0));
        const testsTaken = wardResults.length;
        let sumPct = 0;
        let bestPct = 0;
        let passCount = 0;
        const bySubject = /* @__PURE__ */ new Map();
        const challenges = [];
        for (const wr of wardResults) {
          const pct = Number(wr.percent || 0);
          sumPct += pct;
          if (pct > bestPct) bestPct = pct;
          if (pct >= 50) passCount++;
          const sName = String(wr.subjectName || "General").trim();
          const cur = bySubject.get(sName) || { subjectName: sName, attempts: 0, sumPercent: 0, bestPercent: 0 };
          cur.attempts++;
          cur.sumPercent += pct;
          if (pct > cur.bestPercent) cur.bestPercent = pct;
          bySubject.set(sName, cur);
          if (Array.isArray(wr.details)) {
            for (const det of wr.details) {
              const isRight = Boolean(det?.isCorrect || det?.correct);
              if (!isRight && !det?.pendingReview) {
                challenges.push({
                  subjectName: sName,
                  category: String(det?.category || ""),
                  questionText: String(det?.text || ""),
                  createdAt: Number(wr.createdAt || 0)
                });
              }
            }
          }
        }
        const subjectBreakdown = Array.from(bySubject.values()).map((sb) => ({
          subjectName: sb.subjectName,
          attempts: sb.attempts,
          avgPercent: sb.attempts > 0 ? Math.round(sb.sumPercent / sb.attempts) : 0,
          bestPercent: sb.bestPercent
        }));
        const weakSubjects = subjectBreakdown.filter((sb) => sb.avgPercent < 60);
        return {
          id: chId,
          name: String(ch.name || ""),
          studentCode: String(ch.studentCode || ""),
          gradeLevel: ch.gradeLevel ?? 8,
          classSection: String(ch.classSection || ""),
          testsTaken,
          averagePercent: testsTaken > 0 ? Math.round(sumPct / testsTaken) : 0,
          bestPercent: bestPct,
          passRate: testsTaken > 0 ? Math.round(passCount / testsTaken * 100) : 0,
          subjectBreakdown,
          weakSubjects,
          challenges: challenges.slice(0, 12),
          recentTests: wardResults.slice(0, 20).map((wr) => ({
            id: String(wr.id || ""),
            subjectName: String(wr.subjectName || "Quiz"),
            level: String(wr.level || ""),
            score: Number(wr.score || 0),
            total: Number(wr.total ?? wr.totalQuestions ?? 0),
            percent: Number(wr.percent || 0),
            passed: Boolean(wr.passed || Number(wr.percent || 0) >= 50),
            beceGrade: wr.beceGrade || null,
            assignmentId: wr.assignmentId || null,
            createdAt: Number(wr.createdAt || 0)
          }))
        };
      });
      return json({ ok: true, wards });
    }
  ],
  "POST /api/admin/ai-settings": [
    async (ctx) => {
      const b = ctx.body || {};
      if (!await isAdmin(b.passcode)) return error("Not authorised", 401);
      const apiKey = String(b.apiKey || "").trim();
      const enabled = b.enabled !== false;
      const model = String(b.model || "gemini-1.5-flash");
      const { items } = await db.list("settings", { limit: 50 });
      const existing = items.find((i) => i.key === "ai_config");
      const record = {
        key: "ai_config",
        apiKey: apiKey || (existing?.apiKey ?? ""),
        enabled,
        model,
        updatedAt: Date.now()
      };
      if (existing) {
        await db.update("settings", existing.id, record);
      } else {
        await db.add("settings", [record]);
      }
      return json({
        ok: true,
        message: "AI settings updated successfully",
        configured: !!record.apiKey,
        enabled: record.enabled
      });
    }
  ],
  "POST /api/ai/audit-question": [
    async (ctx) => {
      const b = ctx.body || {};
      if (!await isEditor(b.passcode)) return error("Not authorised", 401);
      const q2 = b.question || {};
      const text = String(q2.text || "").trim();
      const options = Array.isArray(q2.options) ? q2.options.map((o) => String(o || "").trim()) : [];
      const correctIndex = Number(q2.correctIndex) || 0;
      const explanation = String(q2.explanation || "").trim();
      const level = String(q2.level || b.level || "");
      const subjectId = String(q2.subjectId || b.subjectId || "");
      const { items: allSubjects } = await db.list("subjects", { limit: 100 });
      const subjectName = resolveSubjectContextNode(
        allSubjects,
        subjectId,
        String(b.subjectName || q2.subjectName || ""),
        level,
        text,
        explanation
      );
      if (!text || options.length !== 4) return error("Invalid question payload", 400);
      const cleaned = options.map((o) => o.trim().toLowerCase());
      const dupes = {};
      const seen = /* @__PURE__ */ new Set();
      for (const opt of cleaned) {
        if (seen.has(opt) && opt !== "") dupes[opt] = true;
        seen.add(opt);
      }
      const hasLocalDuplicates = Object.keys(dupes).length > 0;
      let aiResponse = null;
      const { items } = await db.list("settings", { limit: 50 });
      const aiDoc = items.find((i) => i.key === "ai_config");
      const apiKey = String(aiDoc?.apiKey || process.env.GEMINI_API_KEY || process.env.AI_API_KEY || "").trim();
      if (apiKey && aiDoc?.enabled !== false) {
        try {
          const prompt = `You are an elite curriculum specialist and chief examination auditor for the Ghanaian pre-tertiary and teacher examination system (NaCCA standards for Basic 4-9/BECE, WAEC standards for WASSCE, and NTC/GES Promotion standards).

AUDIT TARGET:
- Subject: ${subjectName}
- Grade Level: ${level}
- Question Text: ${text}
- Option A: ${options[0]}
- Option B: ${options[1]}
- Option C: ${options[2]}
- Option D: ${options[3]}
- Currently Marked Correct: Option ${String.fromCharCode(65 + correctIndex)} (${options[correctIndex] || ""})
- Current Explanation: ${explanation}

CRITICAL RULES & AUDIT REQUIREMENTS:
1. SUBJECT INTEGRITY & DOMAIN RELEVANCE (TOP PRIORITY):
   - Every single option MUST be strictly relevant to the subject '${subjectName}' and the specific concept tested in this question.
   - Absolutely NEVER introduce terms from unrelated subjects (for example, NEVER suggest administrative committees, school management, or computer components for a Science or Mathematics question).
2. DISTRACTOR QUALITY & REALISM:
   - All 4 options must be plausible, academically sound, distinct distractors that represent realistic answers or common student misconceptions within '${subjectName}'.
   - NEVER use 'None of the above', 'All of the above', or non-answers.
   - If options are duplicates, poorly phrased, or missing, replace the duplicate/flawed option with a well-researched, realistic alternative choice that matches the grammatical structure and difficulty of the other options.
3. ACCURATE ANSWER KEY & EXPLANATION:
   - Determine which option is factually, scientifically, and curriculum-wise the true correct answer.
   - If the currently marked correct option is already factually correct, KEEP it as the correct answer and preserve its position unless repairing duplicates.
   - Set 'correctIndex' to the 0-based index of the true correct answer (0 for A, 1 for B, 2 for C, 3 for D).
   - In 'explanation', provide an authoritative, curriculum-grounded explanation explaining why the correct option is right.

Respond strictly in valid JSON format:
{
  "hasIssue": true,
  "issueSummary": "Detailed explanation of detected duplicate or flaw and what was repaired.",
  "correctedOptions": ["Option A", "Option B", "Option C", "Option D"],
  "correctIndex": 0,
  "explanation": "Authoritative curriculum explanation confirming the correct answer."
}`;
          const candidateModels = ["gemini-1.5-flash", "gemini-2.0-flash", "gemini-1.5-flash-8b", "gemini-1.5-pro"];
          for (const m of candidateModels) {
            try {
              const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${encodeURIComponent(apiKey)}`, {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  "x-goog-api-key": apiKey
                },
                body: JSON.stringify({
                  contents: [{ parts: [{ text: prompt }] }],
                  generationConfig: { temperature: 0.2, maxOutputTokens: 1e3 }
                })
              });
              if (res.ok) {
                const data = await res.json();
                const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
                const jsonClean = rawText.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
                const parsed = JSON.parse(jsonClean);
                if (parsed && Array.isArray(parsed.correctedOptions) && parsed.correctedOptions.length === 4) {
                  const hasForbidden = parsed.correctedOptions.some(
                    (opt) => /none\s+of\s+the\s+above|all\s+of\s+the\s+above/i.test(opt)
                  );
                  if (!hasForbidden) {
                    aiResponse = parsed;
                    break;
                  }
                }
              }
            } catch {
            }
          }
        } catch {
        }
      }
      if (!aiResponse) {
        if (hasLocalDuplicates) {
          const duplicateText = Object.keys(dupes).join(", ");
          const fixedOpts = [...options];
          const newDistractor = generateContextualDistractorNode(subjectName, level, text, explanation, options);
          const seenOccurrences = {};
          let targetCorrectIndex = correctIndex;
          for (let idx = 0; idx < fixedOpts.length; idx++) {
            const low = fixedOpts[idx].trim().toLowerCase();
            if (seenOccurrences[low] !== void 0) {
              if (idx === targetCorrectIndex) {
                targetCorrectIndex = seenOccurrences[low];
              }
              fixedOpts[idx] = newDistractor;
              break;
            }
            seenOccurrences[low] = idx;
          }
          aiResponse = {
            hasIssue: true,
            issueSummary: `Duplicate options detected ("${duplicateText}"). Replaced duplicate with a curriculum-aligned, subject-appropriate distractor for ${subjectName}.`,
            correctedOptions: fixedOpts,
            correctIndex: targetCorrectIndex,
            explanation: explanation || `Fixed duplicate options to ensure 4 distinct, curriculum-aligned choices for ${subjectName}.`
          };
        } else {
          aiResponse = {
            hasIssue: false,
            issueSummary: "No duplicate options detected. All 4 choices are distinct.",
            correctedOptions: options,
            correctIndex,
            explanation
          };
        }
      }
      return json({
        ok: true,
        hasIssue: !!aiResponse?.hasIssue,
        issueSummary: aiResponse?.issueSummary || "Audit complete",
        fix: {
          correctedOptions: aiResponse?.correctedOptions || options,
          correctIndex: Number(aiResponse?.correctIndex) || correctIndex,
          explanation: aiResponse?.explanation || explanation
        }
      });
    }
  ],
  "POST /api/ai/apply-fix": [
    async (ctx) => {
      const b = ctx.body || {};
      if (!await isEditor(b.passcode)) return error("Not authorised", 401);
      const qId = String(b.questionId || "").trim();
      const fixed = b.fixed || {};
      if (!qId || !Array.isArray(fixed.options) || fixed.options.length !== 4) {
        return error("Invalid question fix payload", 400);
      }
      const { items } = await db.list("questions");
      const target = items.find((q2) => q2.id === qId);
      if (!target) return error("Question not found", 404);
      const updated = await db.update("questions", qId, {
        ...target,
        text: fixed.text !== void 0 && String(fixed.text).trim() ? String(fixed.text).trim() : target.text,
        options: fixed.options.map((o) => String(o || "").trim()),
        correctIndex: typeof fixed.correctIndex === "number" ? fixed.correctIndex : target.correctIndex,
        explanation: fixed.explanation !== void 0 ? String(fixed.explanation).trim() : target.explanation,
        updatedAt: Date.now()
      });
      return json({ ok: true, message: "Question updated successfully", question: updated });
    }
  ],
  "POST /api/ai/clarify": [
    async (ctx) => {
      const b = ctx.body || {};
      const q2 = b.question || {};
      const text = String(q2.text || "").trim();
      const options = Array.isArray(q2.options) ? q2.options.map((o) => String(o || "").trim()) : [];
      const correctIndex = Number(b.correctIndex ?? q2.correctIndex) || 0;
      const studentChosen = b.studentChosen !== void 0 && b.studentChosen !== null ? Number(b.studentChosen) : null;
      const explanation = String(b.explanation || q2.explanation || "").trim();
      const studentQuestion = String(b.studentQuestion || "Please clarify this answer for me.").trim();
      const level = String(b.level || "");
      const subjectId = String(q2.subjectId || b.subjectId || "");
      const { items: allSubjects } = await db.list("subjects", { limit: 100 });
      const subjectName = resolveSubjectContextNode(
        allSubjects,
        subjectId,
        String(b.subjectName || q2.subjectName || "General Studies"),
        level,
        text,
        explanation
      );
      if (!text) return error("Question text is required", 400);
      const letters = ["A", "B", "C", "D"];
      const correctLetter = letters[correctIndex] || "A";
      const correctText = options[correctIndex] || "Correct answer";
      const studentChosenText = studentChosen !== null && options[studentChosen] ? `${letters[studentChosen] || String.fromCharCode(65 + studentChosen)}) ${options[studentChosen]}` : "Unanswered";
      const { items } = await db.list("settings", { limit: 50 });
      const aiDoc = items.find((i) => i.key === "ai_config");
      const apiKey = String(aiDoc?.apiKey || process.env.GEMINI_API_KEY || process.env.AI_API_KEY || "").trim();
      let reply = "";
      if (apiKey && aiDoc?.enabled !== false) {
        try {
          const prompt = `You are the Codecastic Master AI Tutor, an exceptional Ghanaian master educator (National Best Teacher standard) and curriculum authority for the Ghanaian pre-tertiary and teacher examination system (NaCCA standards for Basic 4-9/BECE, WAEC standards for WASSCE, and NTC/GES Promotion standards).

EXAM & QUESTION DETAILS:
- Subject: ${subjectName}
- Grade / Exam Level: ${level}
- Question: ${text}
- Option A: ${options[0]}
- Option B: ${options[1]}
- Option C: ${options[2]}
- Option D: ${options[3]}
- Marked Correct Answer: Option ${correctLetter} (${correctText})
- Candidate's Selected Option: ${studentChosenText}
- Official Explanation: ${explanation}
- Candidate's Question / Prompt: "${studentQuestion}"

MANDATORY PEDAGOGICAL & RESEARCH REQUIREMENTS:
1. DEEP ACADEMIC RESEARCH & RIGOUR:
   - Provide an authoritative, in-depth explanation of the academic concept behind this question. Do NOT provide shallow, brief, or generic summaries.
2. OPTION-BY-OPTION DETAILED ANALYSIS (MANDATORY):
   - You MUST systematically analyze ALL 4 OPTIONS (A, B, C, and D) individually:
     * Explain why Option ${correctLetter} is factually and scientifically the correct answer according to the Ghanaian curriculum.
     * For EACH incorrect option, explain specifically why it is false, what misconception it represents, and why it is an invalid distractor.
     * If the candidate chose an incorrect option (${studentChosenText}), specifically explain their exact mistake and how to avoid that specific trap.
3. GHANAIAN EXAMINER INSIGHTS:
   - Provide specific WAEC / NaCCA / GES Chief Examiner insights on this topic (key keywords, common candidate pitfalls, definitions).
4. DOMESTICATED GHANAIAN REAL-WORLD ANALOGY & MNEMONIC:
   - Connect the concept to everyday Ghanaian life, environment, or geography (e.g. Lake Volta, Akosombo, local foods, traditional practices) to help the candidate remember it forever.
   - Absolutely NO foreign/Western pop-culture references.
5. FORMATTING:
   - Use structured markdown with clear headings:
     ### \u{1F3AF} Correct Answer & Core Concept
     ### \u{1F52C} Academic Explanation
     ### \u{1F50D} Option-by-Option Breakdown
     ### \u{1F4CA} Diagnostic on Candidate's Choice
     ### \u{1F4A1} Ghanaian Examiner Tips
     ### \u{1F1EC}\u{1F1ED} Ghanaian Memory Hook
   - End with warm, authentic Ghanaian encouragement.`;
          const candidateModels = ["gemini-1.5-flash", "gemini-2.0-flash", "gemini-1.5-flash-8b", "gemini-1.5-pro"];
          for (const m of candidateModels) {
            try {
              const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${encodeURIComponent(apiKey)}`, {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  "x-goog-api-key": apiKey
                },
                body: JSON.stringify({
                  contents: [{ parts: [{ text: prompt }] }],
                  generationConfig: { temperature: 0.3, maxOutputTokens: 1200 }
                })
              });
              if (res.ok) {
                const data = await res.json();
                reply = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
                if (reply) break;
              }
            } catch {
            }
          }
        } catch {
        }
      }
      if (!reply) {
        reply = generateCandidateTutorExplanationNode(
          subjectName,
          level,
          text,
          options,
          correctIndex,
          studentChosen,
          explanation,
          studentQuestion
        );
      }
      return json({ ok: true, reply });
    }
  ],
  ...createSchoolHubRoutes({
    db,
    json,
    error,
    hashPassword,
    publicUser,
    getUserByToken,
    matchesSchool,
    isSuperAdmin
  })
});

// server.ts
var __filename = fileURLToPath(import.meta.url);
var __dirname = path5.dirname(__filename);
var DIST_DIR = path5.resolve(__dirname, "dist");
var MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8"
};
function serveStatic(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.statusCode = 405;
    res.end("Method Not Allowed");
    return;
  }
  const parsedUrl = new URL(req.url || "/", "http://localhost");
  let pathname = decodeURIComponent(parsedUrl.pathname);
  let filePath = path5.join(DIST_DIR, pathname);
  if (!filePath.startsWith(DIST_DIR)) {
    res.statusCode = 403;
    res.end("Forbidden");
    return;
  }
  let stat = null;
  try {
    if (fs7.existsSync(filePath)) {
      stat = fs7.statSync(filePath);
      if (stat.isDirectory()) {
        filePath = path5.join(filePath, "index.html");
        stat = fs7.existsSync(filePath) ? fs7.statSync(filePath) : null;
      }
    }
  } catch {
    stat = null;
  }
  if (!stat || !fs7.existsSync(filePath)) {
    filePath = path5.join(DIST_DIR, "index.html");
    try {
      stat = fs7.statSync(filePath);
    } catch {
      res.statusCode = 404;
      res.end("Application not built yet. Run npm run build.");
      return;
    }
  }
  const ext = path5.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || "application/octet-stream";
  res.statusCode = 200;
  res.setHeader("Content-Type", contentType);
  res.setHeader("Content-Length", stat.size);
  if (ext === ".html") {
    res.setHeader("Cache-Control", "no-cache");
  } else {
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
  }
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  const stream = fs7.createReadStream(filePath);
  stream.pipe(res);
}
var server = http2.createServer(async (req, res) => {
  const url = req.url || "/";
  if (url.startsWith("/api/")) {
    await handler(req, res, () => serveStatic(req, res));
    return;
  }
  serveStatic(req, res);
});
process.on("uncaughtException", (err) => {
  console.error("[Server Error] Uncaught Exception:", err);
});
process.on("unhandledRejection", (reason) => {
  console.error("[Server Error] Unhandled Rejection:", reason);
});
var PORT = process.env.PORT || 3e3;
server.listen(PORT, () => {
  console.log(`Server listening on port ${PORT}`);
});
var server_default = server;
export {
  server_default as default,
  server
};
