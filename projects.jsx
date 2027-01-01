import { LocationFields, locationValue } from './location.jsx';
import React, { useEffect, useRef, useState } from 'react';

export async function request(path, payload, mime = 'application/json') {
  const response = await fetch(
    '/api/projects' + path,
    payload === undefined
      ? {}
      : {
          method: 'POST',
          headers: { 'Content-Type': mime, 'X-Plan-Check': '1' },
          body: mime === 'application/json' ? JSON.stringify(payload) : payload,
        }
  );
  if (response.status === 401) {
    location.replace('/login?next=' + encodeURIComponent(location.pathname));
    throw Error('Please log in again.');
  }
  const result = await response.json();
  if (!response.ok) throw Error(result.error || 'Could not save this change.');
  return result;
}

let account;

export function watchAccount() {
  if ('BroadcastChannel' in window) {
    account = new BroadcastChannel('plot-account');
    account.onmessage = () => location.replace('/workspace');
  }
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) location.reload();
  });
}

export async function auth(action, details = {}) {
  const response = await fetch('/api/auth/' + action, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Plan-Check': '1' },
    body: JSON.stringify(details),
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || 'Please try again.');
  // A different login in this browser also changes the session of open editor tabs.
  account?.postMessage('change');
  const next = new URLSearchParams(location.search).get('next') || '';
  location.replace(
    action === 'logout' ? '/' : /^\/project\/[a-f0-9]{32}$/.test(next) ? next : '/workspace'
  );
}

export function SignOut() {
  const [error, setError] = useState('');
  return (
    <>
      <button
        className="check signout"
        onClick={() => auth('logout').catch((e) => setError(e.message))}
      >
        Log out
      </button>
      {error && <span role="alert">{error}</span>}
    </>
  );
}

export function useCustomerUpdates(live, setEdits, setRate, setOrientation, setSite, plotUid) {
  const [connected, setConnected] = useState(true);
  const [presence, setPresence] = useState(null);
  const version = useRef(live?.version);
  const sequence = useRef(0);
  useEffect(() => {
    if (!live) return;
    let timer,
      active,
      stopped = false;
    let reportLeave = !plotUid && sequence.current > 0;
    const changes = () => location.pathname + '/changes?since=' + version.current;
    // The same two-second poll counts selections even when plot data is unchanged.
    const selection = (uid) => ({
      'X-Plot-View': live.tabId + ':' + ++sequence.current + ':' + (uid || '-'),
    });

    async function refresh() {
      if (stopped || active || document.hidden) return;
      clearTimeout(timer);
      const controller = new AbortController();
      active = controller;
      const timeout = setTimeout(() => controller.abort(), 10000);
      try {
        const response = await fetch(changes(), {
          cache: 'no-store',
          headers: plotUid || reportLeave ? selection(plotUid) : {},
          signal: controller.signal,
        });
        if (stopped || active !== controller) return;
        if (response.status === 404) {
          stopped = true;
          location.reload();
          return;
        }
        if (!response.ok) throw Error('Could not refresh.');
        if (response.status !== 204) {
          const next = await response.json();
          if (stopped || active !== controller) return;
          setEdits(next.edits);
          if ("location" in next) setSite(next.location);
          if (next.orientation) setOrientation(next.orientation);
          if ("pricePerSqFt" in next) setRate(next.pricePerSqFt);
          version.current = next.version;
        }
        reportLeave = false;
        const count = Number(response.headers.get('X-Plot-Viewers'));
        setPresence((prev) =>
          prev?.uid === plotUid && prev?.count === count ? prev : { uid: plotUid, count }
        );
        setConnected(true);
      } catch {
        if (!stopped && active === controller) {
          setPresence(null);
          setConnected(false);
        }
      } finally {
        clearTimeout(timeout);
        if (active === controller) {
          active = null;
          if (!stopped) timer = setTimeout(refresh, 2000);
        }
      }
    }

    function pause() {
      clearTimeout(timer);
      active?.abort();
      active = null;
      setPresence(null);
      if (plotUid) {
        fetch(changes(), { headers: selection(null), cache: 'no-store', keepalive: true }).catch(
          () => {}
        );
      }
    }
    function visibility() {
      if (document.hidden) pause();
      else refresh();
    }
    refresh();
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', pause);
    window.addEventListener('pageshow', refresh);
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    return () => {
      stopped = true;
      active?.abort();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', pause);
      window.removeEventListener('pageshow', refresh);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
    };
  }, [live, setEdits, setRate, setOrientation, setSite, plotUid]);
  return { connected, viewers: plotUid && presence?.uid === plotUid ? presence.count : null };
}

export function UpgradeNotice({ limit }) {
  return (
    <div className="upgradeNotice">
      <strong>{limit === 2 ? 'The demo includes two projects.' : 'Your free account includes one project.'}</strong>
      <div>Need more projects? <a href="https://wa.me/919902376600" target="_blank" rel="noopener noreferrer">
        Upgrade via WhatsApp · +91 99023 76600</a></div>
      <div>Support · <a href="mailto:manoj.officialmail@gmail.com">manoj.officialmail@gmail.com</a></div>
    </div>
  );
}

export function DeleteProject({ item, demo, onDeleted }) {
  const [confirm, setConfirm] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function remove() {
    setBusy(true);
    try {
      await request('/' + item.id + '/delete', { version: item.version, code });
      onDeleted(item.id);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }
  if (!confirm) return (
    <button className="deleteProject" onClick={() => setConfirm(true)}>Delete project</button>
  );
  return (
    <div className="deleteConfirm">
      <p>Delete “{item.title}”? Its customer link will stop working and its enquiries will be archived.</p>
      {demo && <label>Private enquiries code
        <input type="password" autoComplete="off" value={code} onChange={e => setCode(e.target.value)} />
      </label>}
      {error && <p role="alert">{error}</p>}
      <button disabled={busy} onClick={() => { setConfirm(false); setCode(''); setError(''); }}>Cancel</button>
      <button className="deleteProject" disabled={busy || (demo && !code)} onClick={remove}>
        {busy ? 'Deleting…' : 'Confirm delete'}
      </button>
    </div>
  );
}

export function Projects({ project, onCreate, demo }) {
  const [limit, setLimit] = useState(null);
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    request('')
      .then(result => { setLimit(result.limit); setItems(result.projects); })
      .catch((e) => setError(e.message));
  }, []);
  return (
    <div className="projectManager">
      <div className="between">
        <h2>Projects</h2>
        {items && items.length < limit && <button className="primary" onClick={onCreate}>
          + New project
        </button>}
      </div>
      {items && items.length >= limit && <UpgradeNotice limit={limit} />}
      {error ? (
        <p role="alert">{error}</p>
      ) : !items ? (
        <p>Loading projects…</p>
      ) : (
        <div className="projectList">
          {items.map((item) => (
            <div key={item.id}>
            <a
              href={'/project/' + item.id}
              aria-current={item.id === project.id ? 'page' : undefined}
            >
              <div>
                <strong>{item.title}</strong>
                <small>
                  {item.count} plots{item.id === project.id ? ' · Open now' : ''}
                </small>
              </div>
              <span className={item.published ? 'published' : ''}>
                {item.published ? 'Published' : 'Draft'}
              </span>
            </a>
            <DeleteProject item={item} demo={demo} onDeleted={id => {
              if (id === project.id) location.replace('/workspace');
              else setItems(previous => previous.filter(p => p.id !== id));
            }} />
            </div>
          ))}
        </div>
      )}
      <div className="between accountLinks">
        <a href="/workspace">Open workspace</a>
        <SignOut />
      </div>
    </div>
  );
}

export function NewProject({ onBack, busy, setBusy, aiEnabled }) {
  const [useAI, setUseAI] = useState(!!aiEnabled);
  const [name, setName] = useState('');
  const [rate, setRate] = useState('');
  const [siteDraft, setSiteDraft] = useState({});
  const [file, setFile] = useState(null);
  const [sample, setSample] = useState(false);
  const [error, setError] = useState('');
  async function create(event) {
    event.preventDefault();
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      if (!name.trim()) throw Error('Enter a project name.');
      const site = locationValue(siteDraft);
      const path = '?' + new URLSearchParams({ name: name.trim(), ...(rate && { pricePerSqFt: rate }),
        ...(site && {location:JSON.stringify(site)}) });
      let result;
      if (sample) result = await request(path, { sample: true });
      else {
        if (!file || !file.size || file.size > 8388608)
          throw Error('Choose a plan file up to 8 MB.');
        const mime = {
          pdf: 'application/pdf',
          png: 'image/png',
          jpg: 'image/jpeg',
          jpeg: 'image/jpeg',
        }[file.name.split('.').pop().toLowerCase()];
        if (!mime) throw Error('Choose a PDF or a clear PNG or JPEG grid.');
        result = await request(path + (useAI ? '' : '&ai=off'), file, mime);
      }
      location.assign('/project/' + result.id);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }
  return (
    <div className="projectManager">
      <h2>New project</h2>
      <form className="edit" onSubmit={create}>
        <label>
          Project name
          <input
            autoFocus
            required
            maxLength="80"
            value={name}
            placeholder="Enter the name customers will see"
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          Price per sq ft (₹, optional)
          <input type="text" inputMode="decimal" maxLength={13} pattern="[0-9]{1,10}([.][0-9]{1,2})?"
            title="Enter an amount with up to two decimal places" placeholder="e.g. 2500"
            value={rate} onChange={e => setRate(e.target.value)} />
        </label>
        <LocationFields draft={siteDraft} change={setSiteDraft} request={request} disabled={busy} />
        <label>
          Layout source
          <select
            value={sample ? 'sample' : 'file'}
            onChange={(e) => setSample(e.target.value === 'sample')}
          >
            <option value="file">Upload a plan</option>
            <option value="sample">Use the example layout</option>
          </select>
        </label>
        {!sample && (
          <label>
            Plan file · PDF, PNG or JPEG up to 8 MB
            <input
              type="file"
              accept=".pdf,.png,.jpg,.jpeg"
              required
              onChange={(e) => {
                const f = e.target.files[0];
                setFile(f);
                if (!name && f) setName(f.name.replace(/\.[^.]+$/, '').slice(0, 80));
              }}
            />
          </label>
        )}
        {!sample && <small>The original is saved for this account and excluded from customer links.
          In the shared demo, only upload public samples.</small>}
        {!sample && file && (
          aiEnabled ? (
            <label>
              <span>
                <input type="checkbox" style={{width: 'auto'}} checked={useAI}
                  onChange={e => setUseAI(e.target.checked)} /> Use AI if needed
              </span>
              <small>Only failed or uncertain imports may send this plan to OpenAI. API charges apply.</small>
            </label>
          ) : <small>Local extraction only. No OpenAI key configured.</small>
        )}
        <small>
          This creates a private 3D draft. All plots start as Available. Review the layout before
          publishing.
        </small>
        {error && <small role="alert">{error}</small>}
        <div className="between">
          <button type="button" disabled={busy} onClick={onBack}>
            Back
          </button>
          <button className="primary" disabled={busy}>
            {busy ? 'Creating layout…' : 'Create project'}
          </button>
        </div>
      </form>
    </div>
  );
}

export function Publish({ project, title, counts, onUpdate, busy, setBusy }) {
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [copied, setCopied] = useState(false);
  const input = useRef();
  async function change(action) {
    setBusy(true);
    setError('');
    try {
      const next = await request('/' + project.id + '/' + action, { version: project.version });
      onUpdate(next);
      setConfirm(false);
      setCopied(false);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  async function copy() {
    setError('');
    try {
      await navigator.clipboard.writeText(project.link);
      setCopied(true);
    } catch {
      input.current.select();
      setError('Copy the selected link using your keyboard.');
    }
  }
  return (
    <div className="projectManager">
      <h2>{project.link ? 'Customer link' : 'Publish project'}</h2>
      <strong>{title}</strong>
      <div className="stock">
        {counts.map(([color, label]) => (
          <span key={label}>
            <i style={{ background: color }} />
            {label}
          </span>
        ))}
      </div>
      {project.link ? (
        <>
          <p>
            Anyone with this link can view the layout. Saved changes appear automatically on the
            same link.
          </p>
          <label className="shareField">
            Read-only customer link
            <input readOnly ref={input} value={project.link} onFocus={(e) => e.target.select()} />
          </label>
          <div className="shareActions">
            <button className="primary" onClick={copy}>
              {copied ? 'Copied' : 'Copy link'}
            </button>
            <a href={project.link} target="_blank" rel="noreferrer">
              Open customer view ↗
            </a>
          </div>
        </>
      ) : (
        <p>
          Anyone with the link can see plot numbers, prices and availability. A tilde (~) marks a
          suggested number. Suggested sizes and the source drawing stay private. Future saves go
          live automatically.
        </p>
      )}
      {project.localOnly && (
        <p className="localNotice">
          This link works only on this computer. Configure a network address or HTTPS host to share
          it with other devices.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {!project.link ? (
        <button className="primary" disabled={busy} onClick={() => change('publish')}>
          Publish project
        </button>
      ) : confirm ? (
        <>
          <p>The current link will stop working. Publishing again creates a new link.</p>
          <div className="between">
            <button className="check" disabled={busy} onClick={() => setConfirm(false)}>
              Cancel
            </button>
            <button className="check danger" disabled={busy} onClick={() => change('unpublish')}>
              Confirm unpublish
            </button>
          </div>
        </>
      ) : (
        <button className="link danger" onClick={() => setConfirm(true)}>
          Unpublish project
        </button>
      )}
    </div>
  );
}

export function Enquiries({ sharedDemo, openPlot }) {
  const [query, setQuery] = useState('');
  const [items, setItems] = useState(null);
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  async function load() {
    setLoading(true);
    setError('');
    try {
      const result = await request('/enquiries', { code });
      setItems(result.enquiries);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    if (!sharedDemo) load();
  }, []);
  const term = query.trim().toLowerCase();
  const results = items?.filter(item =>
    [item.customer_name, item.phone, item.project_title, item.plot_label]
      .some(value => String(value).toLowerCase().includes(term)));
  return (
    <section className="inbox">
      {sharedDemo && !items ? (
        <form className="edit" onSubmit={event => { event.preventDefault(); load(); }}>
          <label>Private enquiries code
            <input type="password" required autoComplete="off" value={code}
              onChange={event => setCode(event.target.value)} />
          </label>
          <button className="primary" disabled={loading}>View enquiries</button>
        </form>
      ) : (
        <>
          <div className="inboxTools">
            <strong>All projects {items && '· ' + items.length}</strong>
            <button disabled={loading} onClick={load}>Refresh</button>
          </div>
          {!!items?.length && <input type="search" aria-label="Search enquiries"
            placeholder="Name, phone, project or plot" value={query}
            onChange={event => setQuery(event.target.value)} />}
        </>
      )}
      {loading && <p role="status">Loading enquiries…</p>}
      {error && <p role="alert">{error}</p>}
      {results?.length === 0 && <p>{items.length ? 'No matching enquiries.' : 'No callback requests yet.'}</p>}
      {results?.map(item => (
        <article className="enquiryRow" key={item.id}>
          <div>
            <strong>{item.customer_name}</strong>
            <a href={'tel:' + item.phone}>{item.phone}</a>
            <span>{item.project_title}</span>
            <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString()}</time>
          </div>
          <button onClick={() => openPlot(item)}>
            {item.plot_label.startsWith('Boundary ') ? item.plot_label : 'Plot ' + item.plot_label} →
          </button>
        </article>
      ))}
    </section>
  );
}

export function openEnquiryPlot(item) {
  location.assign('/project/' + item.project_id + '?plot=' + encodeURIComponent(item.plot_uid));
}
