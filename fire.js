// Small Firebase REST client shared by the app and the owner dashboard
window.Fire = (() => {
  const { apiKey, projectId } = window.JAAGRO;
  const root = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents`;
  let session = null, key = "jaagro-session";
  try { session = JSON.parse(localStorage.getItem(key)); } catch {}
  const keep = s => { session = s; try { s ? localStorage.setItem(key, JSON.stringify(s)) : localStorage.removeItem(key); } catch {} };
  const messages = { EMAIL_EXISTS: "This email is already registered. Please log in.", INVALID_LOGIN_CREDENTIALS: "Wrong email or password.", INVALID_EMAIL: "Enter a valid email.", TOO_MANY_ATTEMPTS_TRY_LATER: "Too many attempts. Try later." };
  async function call(url, method, body, token) {
    const headers = { "Content-Type": "application/json" };
    if (token) headers.Authorization = "Bearer " + token;
    const r = await fetch(url, { method, headers, body: body && JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const m = (Array.isArray(j) ? j[0] : j).error?.message || "Request failed";
      throw Object.assign(new Error(messages[m] || m), { status: r.status });
    }
    return j;
  }
  const auth = (name, body) => call(`https://identitytoolkit.googleapis.com/v1/accounts:${name}?key=${apiKey}`, "POST", body);
  async function sign(name, email, password) {
    const j = await auth(name, { email, password, returnSecureToken: true });
    keep({ uid: j.localId, email: j.email, token: j.idToken, refresh: j.refreshToken, until: Date.now() + 3000000 });
  }
  async function token(force) {
    if (force || Date.now() > session.until) {
      const j = await call(`https://securetoken.googleapis.com/v1/token?key=${apiKey}`, "POST", { grant_type: "refresh_token", refresh_token: session.refresh });
      keep({ ...session, token: j.id_token, refresh: j.refresh_token, until: Date.now() + 3000000 });
    }
    return session.token;
  }
  const enc = v => v instanceof Date ? { timestampValue: v.toISOString() } : typeof v === "boolean" ? { booleanValue: v } : { stringValue: String(v) };
  const dec = d => ({ id: d.name.split("/").pop(), ...Object.fromEntries(Object.entries(d.fields || {}).map(([k, v]) => [k, Object.values(v)[0]])) });
  const fields = o => ({ fields: Object.fromEntries(Object.entries(o).map(([k, v]) => [k, enc(v)])) });
  return {
    get session() { return session; },
    signUp: (e, p) => sign("signUp", e, p),
    logIn: (e, p) => sign("signInWithPassword", e, p),
    async google(idToken) {
      const j = await auth("signInWithIdp", { postBody: `id_token=${idToken}&providerId=google.com`, requestUri: "http://localhost", returnSecureToken: true });
      if (!j.idToken) throw new Error("This email already has an account. Log in with your password.");
      keep({ uid: j.localId, email: j.email, token: j.idToken, refresh: j.refreshToken, until: Date.now() + 3000000 });
      return { name: (j.displayName || j.email.split("@")[0]).slice(0, 40), photo: j.photoUrl || "" };
    },
    logOut: () => keep(null),
    idToken: force => token(force),
    reset: email => auth("sendOobCode", { requestType: "PASSWORD_RESET", email }),
    verify: async () => auth("sendOobCode", { requestType: "VERIFY_EMAIL", idToken: await token() }),
    verified: async () => { await token(true); return (await auth("lookup", { idToken: session.token })).users[0].emailVerified; },
    deleteAccount: async () => { await auth("delete", { idToken: await token() }); keep(null); },
    async get(path) {
      try { return dec(await call(`${root}/${path}`, "GET", null, await token())); }
      catch (e) { if (e.status === 404) return null; throw e; }
    },
    set: async (path, data) => call(`${root}/${path}?` + Object.keys(data).map(k => "updateMask.fieldPaths=" + k).join("&"), "PATCH", fields(data), await token()),
    add: async (col, data) => call(`${root}/${col}`, "POST", fields(data), await token()),
    remove: async path => call(`${root}/${path}`, "DELETE", null, await token()),
    async list(col) {
      let out = [], page = "";
      do {
        const j = await call(`${root}/${col}?pageSize=300&pageToken=${page}`, "GET", null, await token());
        out = out.concat((j.documents || []).map(dec)); page = j.nextPageToken || "";
      } while (page);
      return out;
    },
    async inbox() {
      const j = await call(`${root}:runQuery`, "POST", { structuredQuery: { from: [{ collectionId: "notifications" }], where: { fieldFilter: { field: { fieldPath: "target" }, op: "IN", value: { arrayValue: { values: [enc("all"), enc(session.uid)] } } } } } }, await token());
      return j.filter(x => x.document).map(x => dec(x.document)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }
  };
})();
