import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { NewProject, SignOut, auth, request, watchAccount } from './projects.jsx';

const { user, aiEnabled } = JSON.parse(document.getElementById('account').textContent);
const demo = { username: 'demo', password: '123456789' };
const route = location.pathname;
const icons = {
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  diagonal: 'M5 19 19 5M6 5h13v13',
  play: 'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 0 1 19 0ZM10 8.5l5.5 3.5-5.5 3.5Z',
  plus: 'M5 12h14M12 5v14',
  menu: 'M3 6h18M3 12h18M3 18h18',
  eye: 'M2 12Q12 -4 22 12 12 28 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  hide: 'M3 3l18 18M9 5.5Q16 3 22 12l-3 4M6 7.5 2 12q6 9 14 6',
  cube: 'M12 2 22 7.5v10L12 23 2 17.5v-10L12 2Zm0 21V13L2 7.5M12 13l10-5.5M7 5l10 5.4v4.4',
  plan: 'M2 5l7-3 6 3 7-3v17l-7 3-6-3-7 3V5Zm7-3v17m6-14v17M2 13l7-3 6 3 7-3',
  sync: 'M3 10a9 9 0 0 1 15-4l2 2m1-5v6h-6M21 14a9 9 0 0 1-15 4l-2-2m-1 5v-6h6M9 12l2 2 4-4',
  link: 'M9.5 14.5l5-5M8 11l-3 3a4.3 4.3 0 0 0 6 6l3-3M16 13l3-3a4.3 4.3 0 0 0-6-6l-3 3',
  home: 'M2 10 12 2l10 8M5 9v12h14V9m-9 12v-8h4v8',
  check: 'M5 12l4 4L19 6',
};
function Icon({ name, size = 20 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      aria-hidden="true"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={icons[name]} />
    </svg>
  );
}
function Logo() {
  return (
    <a href="/" className="logo" aria-label="PlotVista home">
      <svg width="39" height="41" viewBox="0 0 40 42" aria-hidden="true">
        <path d="M20 2 39 12.5 20 23 1 12.5z" fill="#08604c" />
        <path d="m1 18 19 10.5L39 18v5L20 33.5 1 23z" fill="#689b7e" />
        <path d="m1 27.5 19 10.4 19-10.4" fill="none" stroke="#bc955d" strokeWidth="3.3" />
        <path d="M9 8.2 28.5 19M30 7.6 10.6 18" fill="none" stroke="#fff" strokeWidth="1.2" />
      </svg>
      PlotVista
    </a>
  );
}
function Nav() {
  const [open, setOpen] = useState(false);
  return (
    <header className="nav">
      <div className="wrap bar">
        <Logo />
        {route === '/' && (
          <nav id="links" className={open ? 'opened' : ''} onClick={() => setOpen(false)}>
            <a href="#features">Features</a>
            <a href="#how">How it works</a>
            <a href="#faq">FAQ</a>
          </nav>
        )}
        <div className="actions">
          {user ? (
            route === '/workspace' ? (
              <>
                <span className="me">{user}</span>
                <SignOut />
              </>
            ) : (
              <a className="btn" href="/workspace">
                My projects
                <Icon name="arrow" />
              </a>
            )
          ) : route === '/' ? (
            <>
              <a href="/login">Log in</a>
              <a href="/signup" className="btn">
                Sign up free <Icon name="diagonal" size={16} />
              </a>
            </>
          ) : (
            <a href={route === '/login' ? '/signup' : '/login'}>
              {route === '/login' ? 'Sign up free' : 'Log in'} <Icon name="arrow" size={16} />
            </a>
          )}
          {route === '/' && (
            <button
              className="menu"
              onClick={() => setOpen(!open)}
              aria-expanded={open}
              aria-controls="links"
              aria-label="Menu"
            >
              <Icon name="menu" />
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
function DemoButton({ label = 'Try the demo' }) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  return (
    <>
      <button
        className="btn outline"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          auth('login', demo).catch((e) => {
            setBusy(false);
            setError(e.message);
          });
        }}
      >
        <Icon name="play" size={21} />
        {busy ? 'Opening demo…' : label}
      </button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
function Start({ label = 'Get started free' }) {
  return (
    <a href={user ? '/workspace' : '/signup'} className="btn">
      {user ? 'My projects' : label}
      <Icon name="arrow" />
    </a>
  );
}
function Contours() {
  return (
    <svg
      className="contours"
      viewBox="0 0 800 600"
      preserveAspectRatio="xMidYMid slice"
      fill="none"
      aria-hidden="true"
    >
      {Array.from({ length: 36 }, (_, i) => (
        <path
          key={i}
          d="M-100 500C-10 372 59 486 138 303S240 165 342 167C524 170 471 35 625 26S724 81 815 -45"
          transform={'translate(' + (i * 14 - 135) + ' ' + (i * 13 - 182) + ')'}
        />
      ))}
    </svg>
  );
}

const plots = [
  { id: 24, x: 49, y: 46, area: '1,500', status: 'Available' },
  { id: 16, x: 24, y: 27, area: '1,200', status: 'Reserved' },
  { id: 25, x: 67, y: 55, area: '1,350', status: 'Available' },
  { id: 33, x: 74, y: 36, area: '1,800', status: 'Sold' },
];
function Model() {
  const [active, select] = useState(24);
  return (
    <div
      className="model"
      role="group"
      aria-label="Illustrated plot preview. Select a marker to see details."
    >
      <img
        src="/neighborhood.png"
        fetchPriority="high"
        alt="Illustration of a plotted neighbourhood with a central garden, villas and marked plots"
        width="1536"
        height="1024"
      />
      {plots.map(({ id, x, y, area, status }) => (
        <button
          className="pin"
          style={{ left: x + '%', top: y + '%' }}
          key={id}
          aria-pressed={active === id}
          aria-label={'Plot ' + id + ', ' + area + ' square feet, ' + status}
          onClick={() => select(id)}
        >
          <span className="target" />
          {active === id && (
            <span className="bubble">
              <span className="bubbleTop">
                Plot {id} <span className={'status ' + status}>{status}</span>
              </span>
              <span className="area">{area} sq ft</span>
            </span>
          )}
        </button>
      ))}
    </div>
  );
}
const features = [
  ['plan', 'PDF to 3D', 'Start with the layout you already have.'],
  ['sync', 'Live availability', 'Update a plot once for every buyer.'],
  ['home', 'Home previews', 'See a villa or duplex on a plot.'],
  ['link', 'One share link', 'Let buyers explore without an account.'],
];
const steps = [
  [
    'Upload your layout',
    'Start with a supported PDF, PNG or JPEG. Check the detected boundaries, add missing plot details and confirm sizes before sharing.',
    '/map-preview.png',
    'The Siruvani Avenue 3D site plan with its plots, roads and parks',
  ],
  [
    'Show what could fit',
    'A flat drawing can leave buyers guessing. They can select a plot, try four illustrative home styles and see how the street might look.',
    '/home-preview.png',
    'A villa preview on a selected plot',
  ],
  [
    'Share a live tour',
    'Publish one customer link. Buyers can walk the layout, try day and night views, and see availability changes without asking for a new PDF.',
    '/street-preview.png',
    'A street-level view of a villa at night',
  ],
];
const questions = [
  [
    'Which layouts can I upload?',
    'Use a single-page vector PDF with clear plot boundaries or a sharp PNG or JPEG of a rectangular layout. Files can be up to 8 MB. Some scans, brochures and complex drawings can’t be converted. Review the result against your original.',
  ],
  [
    'What happens if a plot number or size is missing?',
    'You can fill in missing details in the editor. Suggested numbers have a ~ mark. A missing size stays pending until you confirm it.',
  ],
  [
    'Do buyers need an account?',
    'No. A published link opens a read-only tour. In this local version, the link works on this computer by default. Sharing beyond this machine requires network or hosting setup.',
  ],
  [
    'Are the home previews exact building plans?',
    'The 2 BHK, 3 BHK, villa and duplex models are scaled illustrations. An architect can confirm dimensions, setbacks and building feasibility.',
  ],
  [
    'Is signup free?',
    'Yes. Create your own account to start with a blank workspace. The shared demo has two example projects so you can explore first.',
  ],
];
function Landing() {
  const [step, setStep] = useState(0);
  return (
    <main>
      <section className="hero">
        <Contours />
        <div className="wrap introduction">
          <div className="pitch">
            <div className="eyebrow">Interactive site plans</div>
            <h1>
              Bring your plots
              <br />
              to life <em>in 3D.</em>
            </h1>
            <p>
              Turn a 2D layout into an interactive 3D map. Let buyers explore plots, preview homes
              and check live availability from one link.
            </p>
            <div className="ctas">
              <Start />
              {!user && <DemoButton />}
            </div>
          </div>
          <Model />
        </div>
      </section>
      <section className="benefits" id="features" aria-label="Features">
        <div className="wrap">
          {features.map(([icon, title, desc]) => (
            <div className="benefit" key={title}>
              <span className="symbol">
                <Icon name={icon} size={26} />
              </span>
              <div>
                <h3>{title}</h3>
                <p>{desc}</p>
              </div>
            </div>
          ))}
        </div>
      </section>
      <section className="wrap guide" id="how">
        <div className="guideContent">
          <div className="eyebrow">How it works</div>
          <h2>Leave outdated PDFs behind.</h2>
          <p>
            A marked-up plan goes out of date with every sale. Give buyers one link that stays
            current when you update a plot.
          </p>
          <div className="stepList">
            {steps.map(([name, desc], i) => (
              <div className="step" key={name}>
                <button
                  onClick={() => setStep(i)}
                  aria-expanded={step === i}
                  aria-controls={'step' + i}
                >
                  <span>0{i + 1}</span>
                  {name}
                  <Icon name="arrow" />
                </button>
                <p id={'step' + i} hidden={step !== i}>
                  {desc}
                </p>
              </div>
            ))}
          </div>
        </div>
        <div className="screen">
          <img key={step} src={steps[step][2]} loading="lazy" alt={steps[step][3]} />
        </div>
      </section>
      <section className="faq" id="faq">
        <div className="wrap faqBody">
          <div>
            <div className="eyebrow">FAQ</div>
            <h2>Common questions</h2>
          </div>
          <div>
            {questions.map(([title, desc]) => (
              <details key={title}>
                <summary>
                  {title}
                  <Icon name="plus" />
                </summary>
                <p>{desc}</p>
              </details>
            ))}
          </div>
        </div>
      </section>
      <div className="wrap finalCta">
        <h2>Ready to share your first layout?</h2>
        <Start />
      </div>
      <footer>
        <div className="wrap bar">
          <Logo />
          <a href="#root">Back to top ↑</a>
        </div>
      </footer>
    </main>
  );
}

function Account({ signup }) {
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [show, setShow] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    const { username, password } = Object.fromEntries(new FormData(e.currentTarget));
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      await auth(signup ? 'signup' : 'login', { username, password });
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  return (
    <main className="account">
      <Contours />
      <div className="wrap signGrid">
        <div className="authPanel">
          <div className="eyebrow">{signup ? 'Free signup' : 'Account login'}</div>
          <h1>{signup ? 'Create your account' : 'Welcome back'}</h1>
          <p>
            {signup
              ? 'Start with an empty workspace for your own layouts.'
              : 'Log in to open your projects and manage availability.'}
          </p>
          <form onSubmit={submit}>
            <label>
              Username
              <input
                required
                name="username"
                autoComplete="username"
                minLength="3"
                maxLength="32"
                autoCapitalize="none"
                placeholder={signup ? 'Choose a username' : 'Enter your username'}
              />
            </label>
            <div className="passwordField">
              <label htmlFor="password">Password</label>
              <span className="pass">
                <input
                  id="password"
                  name="password"
                  type={show ? 'text' : 'password'}
                  required
                  minLength={signup ? 8 : 1}
                  maxLength="128"
                  autoComplete={signup ? 'new-password' : 'current-password'}
                  placeholder={signup ? 'At least 8 characters' : 'Enter your password'}
                />
                <button
                  type="button"
                  aria-label={show ? 'Hide password' : 'Show password'}
                  onClick={() => setShow(!show)}
                >
                  <Icon name={show ? 'hide' : 'eye'} />
                </button>
              </span>
            </div>
            {error && <p role="alert">{error}</p>}
            <button className="btn" disabled={busy}>
              {busy ? 'Please wait…' : signup ? 'Create free account' : 'Log in'}
              <Icon name="arrow" />
            </button>
          </form>
          <div className="swap">
            {signup ? (
              <span>
                Already have an account? <a href="/login">Log in</a>
              </span>
            ) : (
              <span>
                New to PlotVista? <a href="/signup">Sign up free</a>
              </span>
            )}
          </div>
          {!signup && (
            <div className="demoBox">
              <div>
                <strong>Shared demo</strong>
                <small>demo &nbsp; / &nbsp; 123456789</small>
              </div>
              <DemoButton label="Try demo" />
            </div>
          )}
        </div>
        <div className="miniature">
          <img src="/neighborhood.png" alt="" />
        </div>
      </div>
    </main>
  );
}

function MapPreview({ id }) {
  const ref = useRef(null);
  const [map, setMap] = useState(null);
  useEffect(() => {
    let stopped = false;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      request('/' + id + '/preview')
        .then((data) => {
          if (!stopped) setMap(data);
        })
        .catch(() => {});
    });
    observer.observe(ref.current);
    return () => {
      stopped = true;
      observer.disconnect();
    };
  }, [id]);
  const d = (rings) =>
    rings
      .map((path) => 'M' + path.map((p) => p.map((n) => n.toFixed(2)).join(' ')).join('L') + 'Z')
      .join('');
  let view;
  if (map) {
    const pts = map.site.flatMap((r) => r[0]),
      xs = pts.map((p) => p[0]),
      ys = pts.map((p) => p[1]);
    const x = Math.min(...xs),
      y = Math.min(...ys);
    view = [x, y, Math.max(...xs) - x, Math.max(...ys) - y].join(' ');
  }
  return (
    <div className="thumbnail" ref={ref}>
      {map ? (
        <svg viewBox={view} fillRule="evenodd" aria-hidden="true">
          <path d={map.site.map(d).join('')} fill="#e2d8bb" />
          <path d={map.roads.map(d).join('')} fill="#708a7d" />
          <path d={map.parks.map(d).join('')} fill="#95b759" />
          <path d={map.plots.map(d).join('')} fill="#66a888" stroke="#fcfbeb" strokeWidth=".9" />
        </svg>
      ) : (
        <Icon name="plan" size={43} />
      )}
    </div>
  );
}

function Create({ close }) {
  const ref = useRef(null),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    ref.current.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        if (busy) e.preventDefault();
      }}
      onClose={close}
      aria-label="New project"
    >
      <NewProject aiEnabled={aiEnabled} busy={busy} setBusy={setBusy} onBack={close} />
    </dialog>
  );
}
function Workspace() {
  const [items, setItems] = useState(null),
    [error, setError] = useState(''),
    [creating, setCreating] = useState(false);
  useEffect(() => {
    request('')
      .then((r) => setItems(r.projects))
      .catch((e) => setError(e.message));
  }, []);
  return (
    <main className="workspace wrap">
      <div className="eyebrow">{user === 'demo' ? 'Shared demo workspace' : 'Your workspace'}</div>
      <div className="bar titleRow">
        <h1>My projects</h1>
        {items?.length > 0 && (
          <button className="btn" onClick={() => setCreating(true)}>
            <Icon name="plus" />
            New project
          </button>
        )}
      </div>
      {user === 'demo' && (
        <p>Demo changes are shared. Use a separate account for private projects.</p>
      )}
      {error ? (
        <p role="alert">{error}</p>
      ) : !items ? (
        <p>Loading projects…</p>
      ) : items.length ? (
        <div className="cards">
          {items.map(({ id, title, published, count }) => (
            <a className="card" key={id} href={'/project/' + id}>
              <MapPreview id={id} />
              <div className="cardText">
                <span className={published ? 'status' : 'status draft'}>
                  {published ? 'Published' : 'Draft'}
                </span>
                <h3>{title}</h3>
                <div className="bar">
                  {count} plots <Icon name="arrow" />
                </div>
              </div>
            </a>
          ))}
        </div>
      ) : (
        <div className="empty">
          <img src="/neighborhood.png" alt="" />
          <h2>Start your first project</h2>
          <p>Upload a plan or use a sample to build your first 3D layout.</p>
          <button className="btn" onClick={() => setCreating(true)}>
            <Icon name="plus" />
            New project
          </button>
        </div>
      )}
      {creating && <Create close={() => setCreating(false)} />}
    </main>
  );
}
watchAccount();
document.title =
  ({ '/login': 'Log in', '/signup': 'Sign up', '/workspace': 'My projects' }[route] ||
    'Interactive 3D site plans') + ' · PlotVista';
createRoot(document.getElementById('root')).render(
  <>
    <Nav />
    {route === '/' ? (
      <Landing />
    ) : route === '/workspace' ? (
      <Workspace />
    ) : (
      <Account signup={route === '/signup'} />
    )}
  </>
);
