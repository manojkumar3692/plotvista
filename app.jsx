import { Original } from './original.jsx';
import { LocationForm, LocationView } from './location.jsx';
import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Enquiries,
  openEnquiryPlot,
  Projects,
  NewProject,
  Publish,
  request,
  useCustomerUpdates,
  watchAccount,
} from './projects.jsx';
import { roadSides, facingText } from './frontage.js';
import { PlotFinder, inventoryFor, filterPlots, areaText } from './plotFinder.jsx';
import { start, TOUR_MS } from './scene.js';
import { overlapMap, validate } from './validation.js';
import { homes, soldHome } from './houses.js';
import { prepareInterest, sendInterest } from './interest.cjs';
import {
  availability,
  statuses,
  customerPlan,
  detailOf,
  collision,
  savedValues,
  formatSize,
  plotLookup,
  recordsFor,
} from './records.cjs';
const {
  editable,
  aiEnabled,
  plan: data,
  project: initialProject,
  mapsBrowserKey, mapServices,
  sharedDemo,
  live,
  edits: initialEdits,
} = JSON.parse(document.getElementById('layout').textContent);

if (initialProject) watchAccount();

document.title = data.title + (editable ? ' · Admin' : ' · Plot layout');
const icons = {
  sun: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0',
  moon: 'M20.6 14a9 9 0 0 1-11-11A9.3 9.3 0 1 0 20.6 14Z',
  rain: 'M5 15a5 5 0 0 1 2-9 6 6 0 0 1 11 3 3.5 3.5 0 0 1 .5 7M9 13l-2 5m7-5-2 5m5 0-1 3m-6-1-.5 1',
  street: 'M3 21l5-18m13 18L16 3M12 4v2m0 4v3m0 4v4',
  walk: 'M15 4a1.7 1.7 0 1 1-3.4 0A1.7 1.7 0 1 1 15 4ZM7 12l1.5-4 4-1 3 4 3 1m-6-5-2 7 4 2 1.5 5M10 14l-1.5 4L5 21',
  pause: 'M7 4h3v16H7zM15 4h3v16h-3z',
  play: 'M6 3l14 9-14 9z',
  lot: 'M3 10l9-7 9 7v10h-6v-6H9v6H3z',

  phone:
    'M6 3h3l2 5-2.5 2a15 15 0 0 0 5.5 5.5l2-2.5 5 2v3a3 3 0 0 1-3.4 3A17 17 0 0 1 3 6.4 3 3 0 0 1 6 3Z',
  cube: 'M12 2 2.8 7.1v9.8L12 22l9.2-5.1V7.1L12 2ZM3 7l9 5 9-5M12 12v10',
  plan: 'M3 3h18v18H3z M11 3v8H3 M11 11v10 M11 14h10',
  plus: 'M5 12h14M12 5v14',
  minus: 'M5 12h14',
  zoom: 'M9 4H4v5m11-5h5v5M9 20H4v-5m11 5h5v-5',
  tree: 'M10 21h4m-2 0v-6m0 2-3-3m3 2 3-3M8 17.8C1 17.7 2 9 6.5 8.5a5.5 5.5 0 0 1 11 0C22 9 23 17.7 16 17.8',
  id: 'M10 4 6 20M18 4l-4 16M5 9h16M3 15h16',
  close: 'm6 6 12 12M6 18 18 6',
  right: 'M5 12h14m-6-6 6 6-6 6',
  check: 'M9 5H5v16h14V5h-4M9 3h6v4H9zM8.5 14l2.5 2.5 4.5-5',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0zm-2 5 6 6',
  upload: 'M4 15v5h16v-5M12 16V3m-5 5 5-5 5 5',
  eye: 'M2 12Q12 -3 22 12 12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  back: 'M19 12H5m6-6-6 6 6 6',
};
function Icon({ name }) {
  return (
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={icons[name]} />
    </svg>
  );
}
function Action({ name, title, ...props }) {
  return (
    <button type="button" className="icon" title={title} aria-label={title} {...props}>
      <Icon name={name} />
    </button>
  );
}
const names = ['Matched', 'Suggested', 'Review', 'Edited'];
const colors = ['#218571', '#527db0', '#e9d7af', '#8964a9'];
const areaTable = data.plots.some((row) => row.method === 'area');
const heading = [
  areaTable ? 'Area matched' : 'Dimensions matched',
  'Suggested · check plan',
  'Needs review',
  'Admin edit',
];
const keyOf = (plan) => 'row-admin-v1:' + plan.docId + ':' + (plan.revision || 'initial');
function loadEdits(plan) {
  if (!editable) return {};
  let saved;
  try {
    saved = JSON.parse(localStorage.getItem(keyOf(plan)) || 'null');
  } catch {}
  return savedValues(plan, saved || plan.saved);
}
// Capture the head before the Maps SDK adds scripts and styles.
const standaloneHead = document.head.cloneNode(true);
function download(plan, edits, admin) {
  const copy = admin
    ? { ...plan, saved: edits, revision: crypto.randomUUID() }
    : customerPlan(plan, edits);
  const head = standaloneHead;

  const state = document.getElementById('layout').cloneNode(false);
  state.textContent = JSON.stringify({ editable: admin, plan: copy }).replace(/</g, '\\u003c');
  const app = document.getElementById('runtime');
  const license =
    app.nextSibling?.nodeType === Node.COMMENT_NODE ? '<!--' + app.nextSibling.data + '-->' : '';
  const content =
    '<!doctype html><html lang="en">' +
    head.outerHTML +
    '<body><div id="root"></div>' +
    state.outerHTML +
    app.outerHTML +
    license +
    '</body></html>';
  const url = URL.createObjectURL(new Blob([content], { type: 'text/html' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = plan.title + (admin ? ' - Admin draft.html' : ' - Customer view.html');
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
function Editor({ current, edit, onSave, onCancel, project, split, hidden, openOriginal }) {
  const { row, ref: boundary } = current;
  const [form, setForm] = useState(() => detailOf(row, edit));
  const [dismissed, dismiss] = useState(!!edit?.dismissed);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  async function submit(value) {
    if (saving) return;
    setSaving(true);
    try {
      setError((await onSave(value)) || '');
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }
  const [reset, setReset] = useState(false);
  const dialog = useRef(null);
  useEffect(() => {
    const el = dialog.current;
    if (hidden) return;
    if (split) el.show();
    else el.showModal();
    return () => el.close();
  }, [split,hidden]);
  function field(key) {
    return {
      value: form[key],
      onChange: (e) => {
        setForm({ ...form, [key]: e.target.value });
        setError('');
        setReset(false);
      },
    };
  }
  const suggested = {};
  if (!form.number && row.suggestNumber && (current.guessed || current.number || dismissed))
    suggested.number = String(row.suggestNumber);
  if (!form.size && row.suggestSize) suggested.size = formatSize(row.suggestSize);
  const ai = row.aiSuggestion;
  if (ai?.number && !form.number) suggested.number = ai.number;
  if (ai?.size && !form.size) suggested.size = ai.size;
  return (
    <dialog
      ref={dialog}
      onCancel={(e) => (saving ? e.preventDefault() : onCancel())}
      className={split ? "editDialog splitEdit" : "editDialog"}
    >
      <div className="modal">
        <div className="between">
          <div className="eyebrow">Admin · Boundary {boundary}</div>
          <Action name="close" title="Close editor" disabled={saving} onClick={onCancel} />
        </div>
        <h2>Edit plot details</h2>
        {openOriginal && !split && <button className="link" disabled={saving} onClick={openOriginal}>View original layout</button>}
        <form
          className="edit"
          onSubmit={(e) => {
            e.preventDefault();
            const next = Object.fromEntries(Object.entries(form).map(([k, v]) => [k, v.trim()]));
            submit({ ...next, dismissed });
          }}
        >
          <fieldset disabled={saving}>
            <div className="pair">
              <label>
                Plot number
                <input autoFocus maxLength="24" placeholder="e.g. 34A" {...field('number')} />
              </label>
              <label>
                Size with units
                <input maxLength="72" placeholder="e.g. 30 × 40 ft" {...field('size')} />
              </label>
            </div>
            {!!Object.keys(suggested).length && (
              <div className="proposal">
                <small>{ai ? 'Suggestions including AI' : 'Row suggestion'} · Verify against the plan</small>
                <div className="between">
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      setForm({ ...form, ...suggested });
                      dismiss(false);
                      setError('');
                      setReset(false);
                    }}
                  >
                    Use{' '}
                    {[suggested.number && 'plot ' + suggested.number, suggested.size]
                      .filter(Boolean)
                      .join(' · ')}
                  </button>
                  <button type="button" className="link" onClick={() => dismiss(!dismissed)}>
                    {dismissed ? 'Undo dismissal' : 'Dismiss'}
                  </button>
                </div>
                {dismissed && <small>Save to hide the suggestion and leave the field blank.</small>}
              </div>
            )}
            <div className="pair">
              <label>
                Availability
                <select {...field('status')}>
                  {statuses.map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
              <label>
                Facing
                <select {...field('facing')}>
                  <option value="">Unspecified</option>
                  {[
                    'North',
                    'North-east',
                    'East',
                    'South-east',
                    'South',
                    'South-west',
                    'West',
                    'North-west',
                  ].map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
            </div>
            <label>
              Price with currency
              <input maxLength="50" placeholder="e.g. ₹35,00,000" {...field('price')} />
            </label>
            <label>
              Customer details
              <textarea
                maxLength="400"
                rows="3"
                placeholder="Features, access and other details"
                {...field('details')}
              />
            </label>
            <small>
              {project
                ? project.link
                  ? 'Published project. Saving updates the live customer view.'
                  : 'Saved to this private draft until you publish.'
                : 'Saved in this browser. These details appear in the customer copy.'}{' '}
              The plot outline stays fixed.
            </small>
            {error && <small role="alert">{error}</small>}
            {edit && (
              <button
                type="button"
                className="link revert"
                onClick={() => (reset ? submit(null) : setReset(true))}
              >
                {reset ? 'Confirm removal of my edits' : 'Restore original details'}
              </button>
            )}
            <div className="between">
              <button type="button" onClick={onCancel}>
                Cancel
              </button>
              <button className="primary">{saving ? 'Saving…' : 'Save changes'}</button>
            </div>
          </fieldset>
        </form>
      </div>
    </dialog>
  );
}
function InterestDialog({ current, onClose }) {
  const dialog = useRef(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [errors, setErrors] = useState({});
  const [stage, setStage] = useState('form');
  const sending = stage === 'sending';
  const preview = live?.interestEnabled !== true;
  const complete = stage === 'sent' || stage === 'preview';
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);
  useEffect(() => {
    if (complete) dialog.current.querySelector('h2').focus();
  }, [complete]);

  async function submit(event) {
    event.preventDefault();
    if (sending) return;
    const { payload, errors } = prepareInterest(current.row.uid, name, phone);
    if (errors) {
      setErrors(errors);
      event.currentTarget.elements.namedItem(errors.name ? 'name' : 'phone').focus();
      return;
    }
    setErrors({});
    setStage('sending');
    try {
      setStage(await sendInterest(payload, live));
    } catch {
      setStage('form');
      setErrors({ request: 'We couldn’t confirm your request. Please try again.' });
    }
  }

  return (
    <dialog
      ref={dialog}
      className="interest"
      aria-labelledby="interest-title"
      onCancel={(event) => (sending ? event.preventDefault() : onClose())}
    >
      <div className="modal">
        <div className="between">
          <div className="eyebrow">Plot enquiry{preview && ' · Preview'}</div>
          <Action name="close" title="Close interest form" disabled={sending} onClick={onClose} />
        </div>
        <h2 id="interest-title" tabIndex={-1}>
          {complete ? (preview ? 'Request preview' : 'Interest registered') : 'Register interest'}
        </h2>
        <div className="interestPlot">
          <div className="between">
            <strong>{current.label ? 'Plot ' + current.label : 'Boundary ' + current.ref}</strong>
            <span>
              <i style={{ background: availability[current.status] }} />
              {current.status}
            </span>
          </div>
          <div>
            {data.title}
            {current.label && ' · ' + current.ref}
            {current.size && ' · ' + current.size}
          </div>
          {current.guessed && <small>~ marks a suggested plot number.</small>}
        </div>
        {complete ? (
          <>
            {preview ? (
              <>
                <dl>
                  <dt>Name</dt>
                  <dd>{name.trim()}</dd>
                  <dt>Phone</dt>
                  <dd>{phone.trim()}</dd>
                </dl>
                <p>Preview only. No details were sent or saved.</p>
              </>
            ) : (
              <p>
                The project team received your callback request. The plot’s availability is
                unchanged.
              </p>
            )}
            <div className="between">
              {preview && (
                <button className="link" onClick={() => setStage('form')}>
                  <Icon name="back" />
                  Edit contact details
                </button>
              )}
              <button className="primary" onClick={onClose}>
                Done
              </button>
            </div>
          </>
        ) : (
          <form className="edit" noValidate onSubmit={submit} aria-busy={sending}>
            <fieldset disabled={sending}>
              <label htmlFor="interest-name">
                Your name
                <input
                  id="interest-name"
                  name="name"
                  required
                  autoFocus
                  autoComplete="name"
                  maxLength={100}
                  placeholder="Enter your name"
                  value={name}
                  aria-invalid={!!errors.name}
                  aria-describedby={errors.name ? 'name-error' : undefined}
                  onChange={(e) => {
                    setName(e.target.value);
                    setErrors({ ...errors, name: null, request: null });
                  }}
                />
              </label>
              {errors.name && (
                <small id="name-error" role="alert">
                  {errors.name}
                </small>
              )}
              <label htmlFor="interest-phone">
                Phone number
                <input
                  id="interest-phone"
                  name="phone"
                  type="tel"
                  inputMode="tel"
                  required
                  autoComplete="tel"
                  maxLength={30}
                  placeholder="Enter your phone number"
                  value={phone}
                  aria-invalid={!!errors.phone}
                  aria-describedby={errors.phone ? 'phone-error' : undefined}
                  onChange={(e) => {
                    setPhone(e.target.value);
                    setErrors({ ...errors, phone: null, request: null });
                  }}
                />
              </label>
              {errors.phone && (
                <small id="phone-error" role="alert">
                  {errors.phone}
                </small>
              )}
              <small>
                {preview
                  ? 'Preview only. Your details won’t be sent or saved.'
                  : 'By sending this request, you agree to a call from the project team about this plot.'}{' '}
                This won’t reserve the plot.
              </small>
              {errors.request && <small role="alert">{errors.request}</small>}
              <button type="submit" className="primary">
                {sending ? 'Sending…' : preview ? 'Preview request' : 'Request a call'}
                {!sending && <Icon name="right" />}
              </button>
            </fieldset>
          </form>
        )}
      </div>
    </dialog>
  );
}

function Details({ current, lookup, rate, facing, facts, unit, headlinePrice }) {
  const { row, shownSize, shownNumber, estimated, guessed, details, status, price } =
    current;
  const {area, approximate} = facts || {};
  const normalized = area ? areaText(area, unit) : '';
  const sourceSize = !!live || shownSize === detailOf(row).size;
  return (
    <>
      <h2>
        {shownNumber ? 'Plot ' + (editable ? shownNumber : current.label) : 'Unnumbered plot'}
      </h2>
      {headlinePrice && <div className="plotPrice">{headlinePrice}<small>{facts.total != null ? 'Total plot price' : 'Listed price'}</small></div>}
      {guessed && (
        <div className="inferred">
          {editable && row.idBetween
            ? 'Number inferred between ' + row.idBetween.join(' and ') + '.'
            : 'Suggested plot number · Awaiting confirmation'}
        </div>
      )}
      {shownSize ? <div className="sizes">{shownSize}</div> : !area && <p>Size pending</p>}
      {normalized && normalized !== shownSize && <small>{approximate ? 'Approx. ' : ''}{normalized}</small>}
      {editable && estimated && (
        <small className="inferred">Suggested size · Check before saving</small>
      )}
      {editable && (estimated || sourceSize) && row.evidence && (
        <div className="proof">
          {row.evidence.map(({ kind, source }, axis) => (
            <div key={axis}>
              <b>{(row.size || row.suggestSize)[axis]} m</b>
              <span>
                {kind === 'printed'
                  ? 'Printed inside'
                  : kind === 'shared'
                  ? 'Shared edge'
                  : source
                  ? 'From row via ' + (lookup.get(String(source))?.guessed ? '~' : '') + source
                  : 'Row estimate'}
              </span>
            </div>
          ))}
        </div>
      )}
      {sourceSize && (!editable || !row.evidence) && current.method && (
        <p>
          {
            {
              printed: 'Both lengths are printed on the plan.',
              shared: 'Includes a length from a shared boundary.',
              ocr: 'Read from the image. Verify against the original.',
              text: 'Read from the PDF. Verify against the original.',
              area: 'Area from the printed plot table. Verify against the original.',
            }[current.method]
          }
        </p>
      )}
      {!shownSize && current.edgeLabels?.length > 0 && (
        <p>
          Marked {current.edgeLabels.length === 1 ? 'side' : 'sides'} ·{' '}
          {current.edgeLabels.join(' m, ')} m
        </p>
      )}
      {editable && !shownSize && row.review && <small>{row.review}</small>}
      {(rate || price || status || facing) && (
        <div className="proof">
          {status && (
            <div>
              Availability
              <b className={!editable && status === 'Sold' ? 'soldBadge' : undefined}>{status}</b>
            </div>
          )}
          {facing && (
            <div>
              Facing<b>{facing}</b>
            </div>
          )}
          {rate && <div>Price per sq ft<b>₹{Number(rate).toLocaleString('en-IN')}</b></div>}
          {price && price !== headlinePrice && (
            <div>
              Price<b>{price}</b>
            </div>
          )}
        </div>
      )}
      {details && <p className="public">{details}</p>}
    </>
  );
}

function Comparison({ data, current, close, select }) {
  const ref = useRef(null);
  const [full, setFull] = useState(false),
    [overlay, setOverlay] = useState(true);
  useEffect(() => {
    const el = ref.current;
    el.showModal();
    return () => el.close();
  }, []);
  const { x, y, width, height, url } = data.reference;
  const [cx, cy] = current.row.anchor;
  const r = Math.max(21, ...current.row.shape[0].map(([u, v]) => 1.9 * Math.hypot(u - cx, v - cy)));
  const view = full ? [x, y, width, height] : [cx - r * 1.25, cy - r, r * 2.5, r * 2];
  const path = (rings) =>
    rings.map((r) => 'M' + r.map(([a, b]) => a + ',' + b).join('L') + 'Z').join(' ');
  return (
    <dialog
      ref={ref}
      className="compare"
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="modal">
        <div className="between">
          <div className="eyebrow">
            {data.raster ? 'Source image' : 'Original PDF'} · {current.label ? 'Plot ' + current.label + ' · ' : ''}
            {current.ref}
          </div>
          <Action name="close" title="Close comparison" onClick={close} />
        </div>
        <div className="between compareBar">
          <label>
            <input
              type="checkbox"
              checked={overlay}
              onChange={(e) => setOverlay(e.target.checked)}
            />
            Show outlines
          </label>
          <button className="link" onClick={() => setFull(!full)}>
            <Icon name="zoom" />
            {full ? 'Selected plot' : 'Whole site'}
          </button>
        </div>
        <svg className="source" viewBox={view.join(' ')} aria-label="Plan with extracted boundaries">
          <image x={x} y={y} width={width} height={height} href={url} preserveAspectRatio="none" />
          {overlay && (
            <>
              {data.site.map((shape, i) => (
                <path
                  key={i}
                  d={path(shape)}
                  fill="none"
                  stroke="#0861c3"
                  strokeWidth={full ? 1.8 : 0.35}
                  opacity=".88"
                />
              ))}
              {data.plots.map((row) => (
                <path
                  key={row.uid}
                  d={path(row.shape)}
                  fillRule="evenodd"
                  stroke="#009873"
                  fill="#04b895"
                  fillOpacity=".095"
                  strokeWidth={full ? 0.49 : 0.116}
                  onClick={() => {
                    select(row);
                    setFull(false);
                  }}
                />
              ))}
              <path
                d={path(current.row.shape)}
                fillRule="evenodd"
                stroke="#ee5b20"
                fill="#ff9931"
                fillOpacity=".29"
                strokeWidth={full ? 1.6 : 0.23}
                pointerEvents="none"
              />
            </>
          )}
        </svg>
        <small>
          Blue marks the site, green marks plots and orange marks the selection. Choose any outline
          to inspect it.
        </small>
        {data.declaredArea && (
          <small>
            Outer outline ≈ {Math.round(data.outlineArea).toLocaleString('en')} m². The PDF lists{' '}
            {data.declaredArea.toLocaleString('en')} m². Check exclusions before using areas.
          </small>
        )}
      </div>
    </dialog>
  );
}

function HomeChoices({ selected, change, sold, override }) {
  return (
    <div className="concepts">
      <div className="between">
        <strong>Home preview</strong>
        {override && (
          <button className="link" onClick={() => change(null)}>
            {sold ? 'Reset' : 'Remove'}
          </button>
        )}
      </div>
      <div className="designs">
        {homes.map((kind, k) => (
          <button key={kind} aria-pressed={selected === kind} onClick={() => change(kind)}>
            <svg width="43" height="28" viewBox="0 0 46 30" aria-hidden="true">
              <path d="M1 27h44" stroke="#8cac89" strokeWidth="1.6" />
              <path
                fill="#caab7f"
                d={
                  [
                    'M6 15h33v11H6z',
                    'M5 14h35v12H5z M6 5h23v9H6z',
                    'M7 9h31v17H7z',
                    'M4 5h18v21H4z M24 8h17v18H24z',
                  ][k]
                }
              />
              <path
                fill={k === 0 ? '#ab593c' : '#304b50'}
                d={
                  [
                    'M3 15l8-8h21l10 8z',
                    'M3 13h39v2H3z M4 4h27v2H4z',
                    'M4 10l9-8h19l10 8z M6 16h33v2H6z',
                    'M2 4h21v2H2z M23 7h20v2H23z M3 15h39v2H3z',
                  ][k]
                }
              />
              <path fill="#f8f4e9" d="M8 16h28v10H8z" />
              <path fill="#41667a" d="M10 18h6v5h-6z M29 18h6v5h-6z" />
              {k > 0 && (
                <path
                  fill="#39555f"
                  d={k === 1 ? 'M9 7h15v5H9z' : 'M10 11h9v4h-9z M27 11h9v4h-9z'}
                />
              )}
              <path
                fill="#874c2f"
                d={k === 3 ? 'M17 18h4v8h-4z M24 18h4v8h-4z' : 'M20 17h5v9h-5z'}
              />
              <circle cx="41" cy="21" r="3.3" fill="#769556" />
            </svg>
            {kind}
          </button>
        ))}
      </div>
      <small>Illustrative exteriors · Scaled to fit</small>
    </div>
  );
}

function WalkPad({ move }) {
  return (
    <div className="walkPad surface" aria-label="Walking controls">
      {[
        ['ArrowUp', 'Walk forward', '↑'],
        ['ArrowLeft', 'Turn left', '↶'],
        ['ArrowDown', 'Walk back', '↓'],
        ['ArrowRight', 'Turn right', '↷'],
      ].map(([code, label, glyph]) => (
        <button
          key={code}
          type="button"
          aria-label={label}
          title={label}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            move(code, true);
          }}
          onLostPointerCapture={() => move(code, false)}
          onPointerUp={() => move(code, false)}
          onPointerCancel={() => move(code, false)}
          onKeyDown={(e) => {
            if (e.key === ' ' || e.key === 'Enter') move(code, true);
          }}
          onKeyUp={() => move(code, false)}
          onBlur={() => move(code, false)}
        >
          {glyph}
        </button>
      ))}
    </div>
  );
}

function Issues({ report, records, show }) {
  const [filter, setFilter] = useState('All');
  const rows = records.filter(r => report.issues.has(r.row.uid));
  const filters = [
    ['All', rows],
    ['Number', rows.filter(r => !r.number || report.duplicates.has(r.ref))],
    ['Size', rows.filter(r => !r.size)],
    ['Outline', rows.filter(r => r.row.pdfMismatch || r.aiSuggestion?.land || report.overlaps.has(r.row.uid))],
  ];
  const filtered = filters.find(([name]) => name === filter)[1];
  return (
    <div className="issueList">
      <h2>Layout warnings</h2>
      <small>Only admins see these checks. You can publish with warnings.</small>
      {report.general.map(note => <div className="issueNote" key={note}>{note}</div>)}
      {rows.length > 0 && <>
        <div className="issueFilters">
          {filters.map(([name, items]) => items.length > 0 && (
            <button key={name} aria-pressed={name === filter} onClick={() => setFilter(name)}>
              {name} · {items.length}
            </button>
          ))}
        </div>
        <small>Select a boundary to inspect it in the model.</small>
        <div className="issueRows" key={filter}>
          {filtered.map(r => (
            <button key={r.row.uid} onClick={() => show(r.row)}>
              <span>
                <strong>{r.label ? 'Plot ' + r.label + ' · ' : ''}{r.ref}</strong>
                <small>{report.issues.get(r.row.uid).join(' · ')}</small>
              </span>
              <Icon name="right" />
            </button>
          ))}
        </div>
      </>}
    </div>
  );
}

function ProjectRateForm({ project, rate, onSave }) {
  const [value, setValue] = useState(rate);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  async function save(event) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const next = await request('/' + project.id + '/rate', { version: project.version, value });
      onSave(next, value);
      setMessage('Rate saved.');
    } catch (error) {
      setMessage(error.message);
    } finally {
      setSaving(false);
    }
  }
  return <form className="edit" onSubmit={save}>
    <label>Price per sq ft (₹)
      <input inputMode="decimal" maxLength={13} pattern="[0-9]{1,10}([.][0-9]{1,2})?"
        value={value} disabled={saving} onChange={e => {setValue(e.target.value); setMessage('');}} />
    </label>
    <button className="check" disabled={saving || value === rate}>Save rate</button>
    {message && <small role="status">{message}</small>}
  </form>;
}

function App() {
  const [intro,setIntro] = useState(() =>
    !editable && live && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'loading' : null
  );
  const [preview, setPreview] = useState(null);
  const [minimized, setMinimized] = useState(false);
  const [settings, setSettings] = useState(() => ({
    night: false,
    rain: false,
    motion: !matchMedia('(prefers-reduced-motion: reduce)').matches,
  }));
  const toggle = (key) => setSettings((s) => ({ ...s, [key]: !s[key] }));
  const [comparing, setComparing] = useState(false);
  const [interested, setInterested] = useState(false);
  const [site, setSite] = useState(data.location || null);
  const [showSite, setShowSite] = useState(false);
  useEffect(() => { if (!site) setShowSite(false); }, [site]);
  const [rate, setRate] = useState(data.pricePerSqFt ?? '');
  const [orientation, setOrientation] = useState(() => ({
    entrance: data.entrance ?? null, northDegrees: data.northDegrees ?? null, mainFrontages: data.mainFrontages || {}
  }));
  const [picking,setPicking]=useState(false);
  const [gate,setGate]=useState(null);
  const [destination,setDestination]=useState(null);
  const [journey,setJourney]=useState(null);
  const visitDialog=useRef(null);
  const [northDraft, setNorthDraft] = useState(null);
  const [orientationError, setOrientationError] = useState('');
  const [orientationBusy, setOrientationBusy] = useState(false);
  async function saveOrientation(action, value, plot) {
    setOrientationBusy(true);
    setOrientationError('');
    try {
      const updated = await request('/' + project.id + '/' + action, { version: project.version, value, plot });
      setProject(updated);
      if (action === 'entrance') {
        setOrientation(previous=>({...previous,entrance:value}));
        setPicking(false);
      } else if (action === 'north') {
        setOrientation(previous => ({ ...previous, northDegrees: value }));
        setNorthDraft(null);
      } else {
        setOrientation(previous => {
          const choices = { ...previous.mainFrontages };
          if (value === null) delete choices[plot]; else choices[plot] = value;
          return { ...previous, mainFrontages: choices };
        });
      }
    } catch (err) { setOrientationError(err.message); }
    finally { setOrientationBusy(false); }
  }
  const [project, setProject] = useState(initialProject);
  const canCompare = editable && !!(project || data.reference);
  const [layout,setLayout] = useState('scene');
  const [opened,setOpened] = useState(false);
  function changeLayout(next) {
    setOpened(true);
    setLayout(next);
  }
  useEffect(()=>{
    const narrow = matchMedia('(max-width: 959px)');
    function adjust() { if(narrow.matches) setLayout(prev=>prev==='split'?'original':prev); }
    narrow.addEventListener('change',adjust);
    return ()=>narrow.removeEventListener('change',adjust);
  },[]);
  const [edits, setEdits] = useState(() => initialEdits ?? loadEdits(data));
  const [mode, setMode] = useState('3D'),
    [trees, setTrees] = useState(true),
    [ids, setIds] = useState(true);
  const [detail, setDetail] = useState(null),
    [editing, setEditing] = useState(false),
    [query, setQuery] = useState(''),
    [panel, setPanel] = useState(false);
  const [category, setCategory] = useState(
      editable && !data.plots.some((p) => p.number && p.size) ? 2 : 0
    ),
    [busy, setBusy] = useState(false),
    [gpu, setGpu] = useState(true),
    [missing, setMissing] = useState('');
  const host = useRef(null),
    viewer = useRef(null),
    dialog = useRef(null);
  const records = React.useMemo(() => recordsFor(data, edits), [data, edits]);
  const [filters, setFilters] = useState(null);
  const [areaUnit, setAreaUnit] = useState('sq ft');
  const [browseUnknown, setBrowseUnknown] = useState(false);
  const withFrontage = panel === 'finder' || !!filters;
  const inventory = React.useMemo(() => editable ? [] : inventoryFor(data, records, rate, orientation, withFrontage),
    [records, rate, orientation, withFrontage]);
  const results = React.useMemo(() => filters && filterPlots(inventory, filters), [inventory, filters]);
  const missingGroup = browseUnknown && !!results?.unknown.length;
  const resultRows = results && (missingGroup ? results.unknown : results.matches);
  const highlights = React.useMemo(() => resultRows && new Set(resultRows.map(row => row.uid)), [resultRows]);
  function applyFilters(next, unit) {
    setFilters(next);
    setAreaUnit(unit);
    setBrowseUnknown(false);
    setPanel(false);
    if (next) reset(mode === 'Plan' ? 'Plan' : '3D');
  }
  function stepMatch(delta) {
    const index = resultRows.indexOf(detail);
    const start = index < 0 && delta < 0 ? 0 : index;
    show(resultRows[(start + delta + resultRows.length) % resultRows.length]);
  }
  const overlaps = React.useMemo(() => editable && overlapMap(data.plots), [data]);
  const report = React.useMemo(
    () => editable ? validate(data, records, overlaps) : null,
    [records, overlaps]
  );
  const flagged = editable && (report.issues.size > 0 || report.general.length > 0);
  const summary = flagged && [
    report.issues.size && report.issues.size + (report.issues.size === 1 ? ' plot' : ' plots'),
    report.general.length && report.general.length + (report.general.length === 1 ? ' site warning' : ' site warnings'),
  ].filter(Boolean).join(' · ');
  const lookup = React.useMemo(
    () => new Map(records.filter((r) => r.shownNumber).map((r) => [plotLookup(r.shownNumber), r])),
    [records]
  );
  const groups = React.useMemo(() => {
    const collator = new Intl.Collator('en', { numeric: true });
    const sorted = [...records].sort((a, b) =>
      collator.compare(a.shownNumber || a.ref, b.shownNumber || b.ref)
    );
    return editable
      ? names.map((_, k) => sorted.filter((p) => p.category === k))
      : [
          sorted.filter((r) => r.shownNumber),
          sorted.filter((r) => !r.shownNumber),
          sorted.filter((r) => !r.size),
        ];
  }, [records]);
  const sample =
    (editable && groups[1].find((r) => r.number && r.estimated)) ||
    groups[0].find((r) => r.size) ||
    groups[0][0] ||
    records[0];
  const current = detail && records.find((r) => r.row === detail);
  const { connected, viewers } = useCustomerUpdates(live, setEdits, setRate, setOrientation, setSite, detail?.uid);
  const sides = React.useMemo(() => detail ? roadSides(detail.shape, data.roads, orientation.northDegrees) : [],
    [detail, orientation.northDegrees]);
  const mainEdge = detail && orientation.mainFrontages[detail.uid];
  const facts = current && !editable ? inventory.find(p=>p.row===detail) : null;
  const headlinePrice = facts && (Number.isFinite(facts.total)
    ? '₹'+facts.total.toLocaleString('en-IN',{maximumFractionDigits:2}) : current.price);
  const areaLabel = facts?.area && !facts.approximate ? areaText(facts.area,areaUnit) : '';
  useEffect(() => {
    viewer.current?.north(northDraft ?? orientation.northDegrees);
  }, [northDraft, orientation.northDegrees, gpu]);
  const closeView = !['3D', 'Plan'].includes(mode);
  const walking = mode === 'Walk';
  const sold = !editable && current?.status === 'Sold';
  useEffect(() => {
    if (sold) setInterested(false);
  }, [sold]);
  const mismatch = data.total && data.total !== records.length;
  const caution = data.raster
    ? 'Image draft · Verify outlines and labels'
    : data.plain
    ? 'Vector draft · Verify land uses'
    : mismatch
    ? 'Check plot count against the PDF'
    : '';
  const counts = statuses.map((status) => [
    availability[status],
    status + ' · ' + records.filter((p) => p.status === status).length,
  ]);
  const legend = editable ? [
    ...names.slice(0, groups[3].length ? 4 : 3).map((name, i) => [colors[i], name]),
    ...(data.other.length ? [['#c19874', 'Other uses']] : []),
    ...(data.parks.length ? [['#92b769', 'Park']] : []),
  ] : [];
  function chooseHouse(kind) {
    setPreview(kind);
    viewer.current?.preview(kind);
  }
  function visit(next) {
    if (next === 'Park') {
      setDetail(null);
      setPreview(null);
      viewer.current?.clear();
    }
    viewer.current?.visit(next);
  }
  function show(row) {
    setLayout(prev=>prev==='original'?'scene':prev);
    setMinimized(false);
    setPreview(null);
    setEditing(false);
    setPanel(false);
    setDetail(row);
    setQuery('');
    setMissing('');
    viewer.current?.focus(row);
  }
  function reset(view) {
    setLayout(prev=>prev==='original'?'scene':prev);
    setPreview(null);
    setDetail(null);
    setEditing(false);
    setQuery('');
    setMissing('');
    viewer.current?.reset(view);
  }
  useEffect(() => {
    try {
      viewer.current = start(host.current, data, show, (next) => {
        if (next === '3D' || next === 'Plan') {
          setDetail(null);
          setPreview(null);
        }
        if (next !== 'Plan') setNorthDraft(null);
        setMode(next);
      }, intro ? {
        begin() { setIntro('playing'); },
        finish() { setIntro(null); }
      } : null);
      viewer.current.north(orientation.northDegrees);
      setGpu(true);
      return () => viewer.current.dispose();
    } catch (err) {
      console.error(err);
      setIntro(null);
      setGpu(false);
    }
  }, [data]);
  useEffect(() => {
    viewer.current?.entrance(gate,picking ? point=>{
      if (orientationBusy) return;
      setOrientationError(point ? '' : 'Tap inside a road, away from plots and parks.');
      if (point) setGate(point);
    } : null);
  },[gate,picking,orientationBusy,gpu]);
  useEffect(()=>{
    if (destination) visitDialog.current?.showModal();
    else visitDialog.current?.close();
  },[destination]);
  useEffect(() => {
    if (!intro && !journey) return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const skip = () => journey ? viewer.current?.skipVisit() : viewer.current?.skipIntro();
    const escape = e => { if (e.key === 'Escape') skip(); };
    window.addEventListener('keydown',escape);
    reduced.addEventListener('change',skip);
    return () => {
      window.removeEventListener('keydown',escape);
      reduced.removeEventListener('change',skip);
    };
  },[!!intro,journey]);
  useEffect(() => {
    viewer.current?.settings(settings);
  }, [settings]);
  useEffect(() => {
    viewer.current?.update(records, editable, report?.issues, highlights);
  }, [records, report, highlights]);
  useEffect(()=>{
    if (!editable) viewer.current?.annotate(current,sides,mainEdge,areaLabel);
  },[current,sides,mainEdge,areaLabel]);
  useEffect(() => {
    if (!initialProject) return;
    const url = new URL(location.href);
    const uid = url.searchParams.get('plot');
    const row = uid && data.plots.find(plot => plot.uid === uid);
    if (!row) return;
    url.searchParams.delete('plot');
    history.replaceState(null, '', url);
    const ready = new ResizeObserver(() => {
      if (host.current?.clientWidth && viewer.current) {
        ready.disconnect();
        show(row);
      }
    });
    ready.observe(host.current);
    return () => ready.disconnect();
  }, []);
  useEffect(() => {
    if (panel) dialog.current?.showModal();
    else dialog.current?.close();
  }, [panel]);
  function find(e) {
    e.preventDefault();
    const id = plotLookup(query);
    const item = id && (lookup.get(id) || records.find((r) => r.ref === id));
    if (item && !editable && gpu && settings.motion && data.roads?.length &&
        !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setMissing('');
      setDestination(item);
    } else if (item) show(item.row);
    else setMissing('No plot found with this number. Select its outline or browse the plot list.');
  }
  function goToPlot(drive) {
    const {row,label,ref}=destination;
    setDestination(null);
    const arrive=()=>{ setJourney(null); show(row); };
    if (drive && viewer.current?.startRide(row,orientation.entrance,orientation.mainFrontages[row.uid],arrive)) {
      setJourney(label || ref);
      setDetail(null);
      setPreview(null);
      setQuery('');
    } else {
      show(row);
      if (drive) setMissing('No connected driving route found. Showing the plot directly.');
    }
  }
  async function save(value) {
    const next = value || detailOf(detail);
    if (next.number && /^[~]/.test(next.number))
      return 'Enter a number without the suggestion symbol.';
    if (collision(records, detail, next.number)) return 'Another plot already has that number.';
    const updated = { ...edits };
    if (
      !value ||
      (!value.dismissed &&
        JSON.stringify(detailOf(detail)) === JSON.stringify(detailOf(detail, value)))
    )
      delete updated[detail.uid];
    else updated[detail.uid] = value;
    if (project) {
      const nextProject = await request('/' + project.id + '/plots/' + detail.uid, {
        version: project.version,
        value: updated[detail.uid] ?? null,
      });
      setProject(nextProject);
    } else {
      try {
        localStorage.setItem(keyOf(data), JSON.stringify(updated));
      } catch {
        return 'Storage is blocked or full. Enable local storage to save.';
      }
    }
    setEdits(updated);
    setEditing(false);
  }
  const panelNames = {
    finder: 'Find my ideal plot',
    admin: 'Admin',
    enquiries: 'Customer enquiries',
    projects: 'Projects',
    create: 'New project',
    publish: 'Publishing',
    list: editable ? 'Plan check' : 'Plot directory',
    issues: 'Plan check',
  };
  function closePanel() {
    if (!busy) setPanel(false);
  }
  return (
    <main className={[(site?'hasSite':''),canCompare?'sourceEnabled':'',(intro || journey)?'introducing':''].join(' ')}>
      <dialog ref={visitDialog} className="visitChoice" aria-labelledby="visitTitle" onCancel={()=>setDestination(null)}>
        <div className="eyebrow">Virtual site visit</div>
        <h2 id="visitTitle">Plot {destination?.label || destination?.ref}</h2>
        <p>Follow a car through the layout and meet your guide at the plot.</p>
        <button className="primary" onClick={()=>goToPlot(true)}>Take me there →</button>
        <button className="check" onClick={()=>goToPlot(false)}>Go directly</button>
        <button className="dismissVisit" aria-label="Cancel" onClick={()=>setDestination(null)}>×</button>
      </dialog>
      {journey && <div className="visitHud surface">
        <div><div className="eyebrow">Virtual site visit</div><strong>Plot {journey}</strong></div>
        <button className="primary" autoFocus onClick={()=>viewer.current?.skipVisit()}>Skip →</button>
      </div>}
      {intro && <div className={'projectIntro '+intro} style={{'--tour-duration':TOUR_MS+'ms'}}>
        <div className="introTitle">
          <span>Welcome to</span>
          <h2>{data.title}</h2>
        </div>
        <button autoFocus onClick={()=>viewer.current?.skipIntro()}>Skip intro <span aria-hidden="true">→</span></button>
        <div className="introProgress" aria-hidden="true"/>
      </div>}
      {site && showSite && <LocationView services={mapServices} browserKey={mapsBrowserKey} key={site.lat+','+site.lng} site={site} title={data.title}
        back={mode === 'Plan' ? 'top view' : '3D'} onClose={() => setShowSite(false)}
        endpoint={live ? window.location.pathname+'/surroundings' : project && '/api/projects/'+project.id+'/surroundings'}
        share={live ? window.location.origin + window.location.pathname : project?.link} />}
      <header inert={picking || !!journey || !!intro || (editing && layout!=='scene')} className={project ? 'projectHeader' : ''}>
        <div className="identity">
          <a
            className="brandMark"
            href={project ? '/workspace' : undefined}
            aria-label={project ? 'Open workspace' : undefined}
          >
            <svg width="37" height="39" viewBox="0 0 40 42" aria-hidden="true">
              <path d="M20 2 39 12.5 20 23 1 12.5z" fill="#115f51" />
              <path d="m1 18 19 10.5L39 18v5L20 33.5 1 23z" fill="#689684" />
              <path d="m1 27.5 19 10.4 19-10.4" fill="none" stroke="#bc955d" strokeWidth="3.3" />
              <path d="M9 8.2 28.5 19M30 7.6 10.6 18" fill="none" stroke="#fff" strokeWidth="1.2" />
            </svg>
          </a>
          <div>
            <h1 title={data.title}>{data.title}</h1>
            <div className="eyebrow">
              {project
                ? project.link
                  ? 'Admin · Published'
                  : 'Admin · Draft'
                : editable
                ? 'Plot layout  /  Admin'
                : live
                ? connected
                  ? 'Live availability'
                  : 'Reconnecting · Data may be outdated'
                : 'Interactive site plan'}
            </div>
          </div>
        </div>
        <div className="switch" aria-label="View">
          {['3D', 'Plan'].map((m) => (
            <button key={m} aria-pressed={layout!=='original' && mode === m} onClick={() => {
              if (layout==='original' && (mode===m || (m==='3D' && mode!=='Plan'))) changeLayout('scene');
              else reset(m);
            }}>
              <Icon name={m === '3D' ? 'cube' : 'plan'} />
              {m === '3D' ? '3D view' : 'Top view'}
            </button>
          ))}
          {canCompare && <button title="Original layout" aria-pressed={layout!=='scene'}
            onClick={()=>changeLayout(layout==='scene'?'original':'scene')}>Original</button>}
          {site && <button onClick={() => setShowSite(true)} aria-haspopup="dialog">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="3"/>
            </svg>Location
          </button>}
        </div>
        <div className="tools">
          {!editable && <button className="check findButton" title="Find my ideal plot" aria-pressed={!!filters}
            onClick={() => setPanel('finder')}>Filters</button>}
          {project && editable && (
            <button className="check inboxShortcut" title="Customer enquiries" aria-label="Customer enquiries"
              onClick={() => setPanel('enquiries')}>
              <Icon name="phone" /><span>Enquiries</span>
            </button>
          )}
          {project && (
            <button
              className="check projectsButton"
              onClick={() => setPanel('projects')}
              title="Projects"
              aria-label="Projects"
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M2 5h7l2 3h11v12H2zM2 11h20" />
              </svg>
              <span>Projects</span>
            </button>
          )}
          <button
            className={'check' + (flagged ? ' hasWarnings' : '')}
            aria-label={editable ? 'Plan check' : 'Browse plots'}
            title={editable ? 'Plan check' : 'Browse plots'}
            onClick={() => setPanel('list')}
          >
            <Icon name={editable ? 'check' : 'plan'} />
            <span>{editable ? 'Plan check' : 'Plots'}</span>
            <strong>
              {editable ? groups[0].length + '/' : ''}
              {records.length}
            </strong>
          </button>
          {editable && (
            <button
              className={project ? 'check adminButton' : 'primary adminButton'}
              onClick={() => setPanel('admin')}
              title="Admin"
            >
              <svg
                width="17"
                height="17"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeLinecap="round"
                strokeWidth="1.7"
                fill="none"
              >
                <path d="M4 6h9m5 0h2M4 12h3m5 0h8M4 18h9m5 0h2" />
                <circle cx="15.5" cy="6" r="2.5" />
                <circle cx="9.5" cy="12" r="2.5" />
                <circle cx="15.5" cy="18" r="2.5" />
              </svg>
              Admin
            </button>
          )}
          {project && (
            <button className="primary publishButton" onClick={() => setPanel('publish')}>
              {project.link ? 'Share' : 'Publish'}
            </button>
          )}
        </div>
      </header>
      <div inert={!!journey || !!intro} className={'layoutWorkspace '+layout}>
      {canCompare && opened && <Original project={project} reference={data.reference} layout={layout}
        change={changeLayout} selected={current} demo={sharedDemo} editing={editing}/>}
      <section inert={layout==='original' || (layout==='split' && editing)}
        className={[
          picking ? 'map pickingGate' : 'map',
          settings.night ? 'night' : '',
          settings.rain && mode !== 'Plan' ? 'wet' : '',
          closeView ? 'near' : '',
          walking ? 'walking' : '',
        ].join(' ')}
      >
        <div className="viewer" ref={host} />
        {!gpu && (
          <div className="gpu">
            Open this file in a browser with WebGL 2 and hardware acceleration enabled.
          </div>
        )}
        <div className="explore">
          <div className="surface tourModes">
            {current && (
              <button
                title="Plot view"
                aria-label="Plot view"
                aria-pressed={mode === 'Plot'}
                onClick={() => visit('Plot')}
              >
                <Icon name="lot" />
                Plot
              </button>
            )}
            <button
              title="Street view"
              aria-label="Street view"
              aria-pressed={mode === 'Street'}
              onClick={() => visit('Street')}
            >
              <Icon name="street" />
              Street
            </button>
            {data.parks.length > 0 && (
              <button
                title="Park view"
                aria-label="Park view"
                aria-pressed={mode === 'Park'}
                onClick={() => visit('Park')}
              >
                <Icon name="tree" />
                Park
              </button>
            )}
            <button
              title={walking ? 'Exit walk' : 'Walking view'}
              aria-label={walking ? 'Exit walk' : 'Walking view'}
              aria-pressed={walking}
              onClick={() => (walking ? reset('3D') : visit('Walk'))}
            >
              <Icon name="walk" />
              {walking ? 'Exit' : 'Walk'}
            </button>
          </div>
          <div className="surface weatherTools">
            <Action
              name={settings.night ? 'sun' : 'moon'}
              title={settings.night ? 'Switch to day' : 'Switch to night'}
              onClick={() => toggle('night')}
            />
            <Action
              name="rain"
              title="Toggle rain"
              aria-pressed={settings.rain}
              disabled={mode === 'Plan'}
              onClick={() => toggle('rain')}
            />
            <Action
              name={settings.motion ? 'pause' : 'play'}
              title={settings.motion ? 'Pause motion' : 'Start motion'}
              disabled={mode === 'Plan'}
              onClick={() => toggle('motion')}
            />
          </div>
        </div>
        {picking && <div className="gateSetup surface">
          <strong>Mark the entrance</strong>
          <div>Tap the road where visits should start. Drag to rotate or zoom in for precision.</div>
          {orientationError && <small role="alert">{orientationError}</small>}
          <div className="gateActions">
            <button className="primary" disabled={!gate || orientationBusy} onClick={()=>saveOrientation('entrance',gate)}>Save entrance</button>
            {orientation.entrance && <button disabled={orientationBusy} onClick={()=>saveOrientation('entrance',null)}>Use automatic</button>}
            <button disabled={orientationBusy} onClick={()=>setPicking(false)}>Cancel</button>
          </div>
        </div>}
        {northDraft !== null && <div className="northSetup surface">
          <label>Rotate the arrow to match north on your layout
            <input aria-label="North angle" type="range" min="0" max="359" step="1" disabled={orientationBusy}
              value={northDraft} onChange={e => setNorthDraft(Number(e.target.value))} />
          </label>
          <span>{northDraft}°</span>
          <button disabled={orientationBusy} onClick={() => saveOrientation('north', northDraft)}>Save north</button>
          <button disabled={orientationBusy} onClick={() => setNorthDraft(null)}>Cancel</button>
          {orientationError && <small role="alert">{orientationError}</small>}
        </div>}
        {walking && <WalkPad move={(key, on) => viewer.current?.walk(key, on)} />}
        <div className="searchbox">
          <form className="surface" onSubmit={find}>
            <Icon name="search" />
            <input
              aria-label="Find a plot by number"
              placeholder="Find plot number"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setMissing('');
              }}
            />
            <button aria-label="Find plot">
              <Icon name="right" />
            </button>
          </form>
          {missing && (
            <div className="surface missing" role="alert">
              {missing}
            </div>
          )}
          {current ? (
            <article
              className={'surface selection' + (sold ? ' soldSelection' : '') + (minimized ? ' minimized' : '')}
              aria-live="polite"
            >
              {minimized && <div className="plotBar">
                <button aria-expanded="false" onClick={() => setMinimized(false)}>
                  {current.label ? 'Plot ' + current.label : current.ref} · {headlinePrice || 'Details'}
                </button>
                <button onClick={() => reset(mode)}>Full layout</button>
              </div>}
              <div className="between">
                <div className="eyebrow">
                  {editable ? heading[current.category] : 'Plot details'} · {current.ref}
                </div>
                <span className="mobileMinimize">
                  <Action name="minus" title="Minimize plot details" onClick={() => setMinimized(true)} />
                </span>
                <span className="desktopClose">
                <Action
                  name="close"
                  title="Close details"
                  onClick={() => {
                    setDetail(null);
                    setPreview(null);
                    setEditing(false);
                    viewer.current?.clear();
                  }}
                />
                </span>
              </div>
              <Details facts={facts} headlinePrice={headlinePrice} unit={areaUnit} current={current} lookup={lookup} rate={rate}
                facing={facingText(sides, mainEdge, current.facing)} />
              {editable && project && sides.length > 1 && <label>Main road frontage
                <select disabled={orientationBusy} value={sides.find(s => s.edges.includes(mainEdge))?.edges[0] ?? ''}
                  onChange={e => saveOrientation('frontage', e.target.value === '' ? null : Number(e.target.value), detail.uid)}>
                  <option value="">No main road selected</option>
                  {sides.map(side => <option key={side.direction} value={side.edges[0]}>{side.direction}</option>)}
                </select>
                {orientationError && <small role="alert">{orientationError}</small>}
              </label>}
              {editable && report.issues.has(current.row.uid) && (
                <button className="issueNote" onClick={() => setPanel('issues')}>
                  <span>{report.issues.get(current.row.uid).join(' · ')}</span>
                  <Icon name="right" />
                </button>
              )}
              {!editable && (
                <HomeChoices
                  selected={preview || (sold && mode !== 'Plan' ? soldHome(current.row) : null)}
                  sold={sold}
                  override={preview}
                  change={chooseHouse}
                />
              )}
              {viewers > 0 && (
                <div className="viewing" title="Active customer browsers, including yours">
                  <Icon name="eye" />
                  {viewers === 1
                    ? '1 person is viewing this plot'
                    : viewers + ' people are viewing this plot'}
                </div>
              )}
              {editable ? (
                <button className="primary editButton" onClick={() => setEditing(true)}>
                  Edit details
                </button>
              ) : sold ? null : (
                <button
                  className="primary editButton interestButton"
                  aria-haspopup="dialog"
                  onClick={() => setInterested(true)}
                >
                  <Icon name="phone" /> I'm interested
                </button>
              )}
              <div className="between">
                {editable && data.reference && (
                  <button className="link" onClick={() => setComparing(true)}>
                    <Icon name="plan" />
                    {data.raster ? 'Compare image' : 'Compare PDF'}
                  </button>
                )}
                <button className="link" onClick={() => reset(mode)}>
                  <Icon name="back" />
                  Full layout
                </button>
              </div>
            </article>
          ) : (
            <>
              {flagged && !missing && (
                <button className="quick warningLink" onClick={() => setPanel('issues')}>
                  <b>!</b> Review {summary}
                </button>
              )}
              <button className="quick" onClick={() => show(sample.row)}>
                <Icon name="eye" />
                {sample.label ? 'Inspect plot ' + sample.label : 'Inspect unnumbered plot'}
              </button>
            </>
          )}
        </div>
        <div className="rail">
          <div className="surface zoomTools">
            {!walking && (
              <Action name="plus" title="Zoom in" onClick={() => viewer.current?.zoom(1.55)} />
            )}
            {!walking && (
              <Action name="minus" title="Zoom out" onClick={() => viewer.current?.zoom(0.65)} />
            )}
            <Action name="zoom" title="Fit layout" onClick={() => reset(mode)} />
          </div>
          <div className="surface">
            {data.trees.length > 0 && (
              <Action
                name="tree"
                title="Toggle trees"
                aria-pressed={trees}
                onClick={() => {
                  setTrees(!trees);
                  viewer.current?.trees(!trees);
                }}
              />
            )}
            {!closeView && (
              <Action
                name="id"
                title="Toggle plot numbers"
                aria-pressed={ids}
                onClick={() => {
                  setIds(!ids);
                  viewer.current?.ids(!ids);
                }}
              />
            )}
          </div>
        </div>
        {editable && <div className="legend surface">
          {legend.map(([color, label]) => (
            <span key={color}>
              <i style={{ background: color }} />
              {label}
            </span>
          ))}
        </div>}
        <div className="hints">
          {walking
            ? 'Drag to look · Hold arrows or use W A S D to walk · Esc to exit'
            : closeView
            ? mode + ' view · Drag to orbit · Scroll to zoom'
            : mode === '3D'
            ? 'Drag to orbit · Right-drag to pan · Scroll to zoom'
            : 'Drag to pan · Scroll to zoom'}
        </div>
      </section>
      </div>
      {results ? <footer className="finderResults">
        <button onClick={() => setPanel('finder')} aria-live="polite">
          {resultRows.length} {missingGroup ? 'missing info' : resultRows.length === 1 ? 'match' : 'matches'}
        </button>
        <button aria-label="Previous result" disabled={!resultRows.length} onClick={() => stepMatch(-1)}>←</button>
        <button aria-label="Next result" disabled={!resultRows.length} onClick={() => stepMatch(1)}>→</button>
        {!!results.unknown.length && <button onClick={() => {
          setBrowseUnknown(!missingGroup);
          reset(mode === 'Plan' ? 'Plan' : '3D');
        }}>{missingGroup ? 'Matches' : 'Missing info'} ({missingGroup ? results.matches.length : results.unknown.length})</button>}
        <button onClick={() => applyFilters(null,areaUnit)}>Clear</button>
      </footer> : <footer>
        <span>
          <b />
          {caution ||
            (editable
              ? groups[0].length +
                ' matched · ' +
                groups[1].length +
                ' suggested · ' +
                groups[2].length +
                ' for review' +
                (groups[3].length ? ' · ' + groups[3].length + ' edited' : '')
              : records.some((r) => r.guessed)
              ? records.length + ' plots · ~ marks a suggested number'
              : 'Select any of the ' + records.length + ' plots for details')}
        </span>
        <span>Illustrative 3D view{data.scale ? ' · Source scale 1:' + data.scale : ''}</span>
      </footer>}
      <dialog
        ref={dialog}
        onCancel={(e) => {
          e.preventDefault();
          closePanel();
        }}
        onClick={(e) => {
          if (e.target === dialog.current) closePanel();
        }}
      >
        <div className="modal">
          <div className="between">
            <div className="eyebrow">{panelNames[panel]}</div>
            <Action
              name="close"
              title={
                panel === 'list' && !editable
                  ? 'Close directory'
                  : 'Close ' + panelNames[panel]?.toLowerCase()
              }
              disabled={busy}
              onClick={closePanel}
            />
          </div>
          {panel === 'finder' && !editable ? (
            <PlotFinder inventory={inventory} initial={filters} unit={areaUnit} onApply={applyFilters} />
          ) : panel === 'enquiries' && project && editable ? (
            <Enquiries sharedDemo={sharedDemo} openPlot={item => {
              const row = item.project_id === project.id && data.plots.find(p => p.uid === item.plot_uid);
              if (row) show(row);
              else openEnquiryPlot(item);
            }} />
          ) : panel === 'issues' && editable ? (
            <Issues report={report} records={records} show={show} />
          ) : panel === 'projects' && project ? (
            <Projects project={project} demo={sharedDemo} onCreate={() => setPanel('create')} />
          ) : panel === 'create' && project ? (
            <NewProject aiEnabled={aiEnabled} onBack={() => setPanel('projects')} busy={busy} setBusy={setBusy} />
          ) : panel === 'publish' && project ? (
            <Publish
              project={project}
              title={data.title}
              counts={counts}
              onUpdate={setProject}
              busy={busy}
              setBusy={setBusy}
            />
          ) : panel === 'admin' && editable ? (
            <div className="admin">
              <h2>Manage layout</h2>

              {project && <button className="check" disabled={!gpu} onClick={() => {
                reset('Plan'); setPanel(false); setOrientationError('');
                setNorthDraft(orientation.northDegrees ?? 0);
              }}>{orientation.northDegrees == null ? 'Set north' : 'Adjust north'}</button>}
              {project && <button className="check" disabled={!gpu || !data.roads?.length} onClick={()=>{
                setPanel(false); setNorthDraft(null); setLayout('scene'); reset('3D');
                setOrientationError(''); setGate(orientation.entrance); setPicking(true);
              }}>{orientation.entrance ? 'Move entrance' : 'Mark entrance'}</button>}
              {project && <LocationForm project={project} site={site} request={request}
                onSave={(next,value) => { setProject(next); setSite(value); }} />}
              {project && <ProjectRateForm project={project} rate={rate} onSave={(next, value) => {
                setProject(next);
                setRate(value);
              }} />}
              {project && (
                <div className="projectActions">
                  <button className="check" onClick={() => setPanel('projects')}>
                    Manage projects
                  </button>
                  <button className="primary" onClick={() => setPanel('publish')}>
                    {project.link ? 'Share link' : 'Publish project'}
                  </button>
                </div>
              )}
              <div className="stock">
                {counts.map(([color, label]) => (
                  <span key={label}>
                    <i style={{ background: color }} />
                    {label}
                  </span>
                ))}
              </div>
              <div className="stats">
                <div>
                  <strong>{records.length}</strong>Boundaries
                </div>
                <div>
                  <strong>{groups[3].length}</strong>Edited
                </div>
                <div>
                  <strong>{records.filter((p) => !p.number).length}</strong>No saved ID
                </div>
              </div>
              <p>
                Select any plot on the map and choose <b>Edit details</b>. Review proposed numbers
                and sizes in Plan check.
              </p>
              <div className="between">
                <button
                  className="check"
                  onClick={() => {
                    setCategory(groups[3].length ? 3 : 2);
                    setPanel('list');
                  }}
                >
                  <Icon name="check" />
                  {groups[3].length ? 'View edits' : 'Review plots'}
                </button>
                {records.some((p) => !p.number) && (
                  <button
                    className="check"
                    onClick={() =>
                      show(
                        (records.find((p) => !p.shownNumber) || records.find((p) => !p.number)).row
                      )
                    }
                  >
                    Find blank plot
                  </button>
                )}
              </div>
              <div className="exports">
                <button className="check" onClick={() => download({ ...data, ...orientation, location:site, pricePerSqFt: rate }, edits, true)}>
                  <Icon name="plan" />
                  Download admin draft
                </button>
                <small>
                  Continue editing on another computer. Includes your edits, source comparison when
                  available and unconfirmed suggestions.
                </small>
                <button className="primary" onClick={() => download({ ...data, ...orientation, location:site, pricePerSqFt: rate }, edits, false)}>
                  <Icon name="eye" />
                  Download customer view
                </button>
                <small>
                  Offline snapshot with suggested numbers marked ~. The source PDF and suggested
                  sizes stay private.
                </small>
              </div>
              <small>
                {project
                  ? 'The server saves your project. Downloaded copies are independent snapshots.'
                  : 'This offline draft saves in your browser. For Projects and Publish, run server.py and open http://127.0.0.1:8731/. Offline edits stay separate.'}
              </small>
            </div>
          ) : (
            <>
              <h2>{records.length} plot outlines</h2>
              {editable && (flagged ? (
                <button className="issueNote" onClick={() => setPanel('issues')}>
                  <span>Review {summary}</span><Icon name="right" />
                </button>
              ) : <small>No layout warnings detected.</small>)}
              {editable && !data.raster && (
                <small className="alignmentStatus">
                  {data.alignmentChecked ? 'Outlines sampled against the PDF.' : 'Automatic PDF alignment check unavailable.'}
                  {data.reference && ' Select a plot to compare it with the original.'}
                </small>
              )}
              {caution && (
                <p role="alert">
                  {caution}. {mismatch ? 'The plan lists ' + data.total + ' plots. ' : ''}Review the
                  drawing before sharing.
                </p>
              )}
              <div className={'filters' + (editable ? ' four' : '')}>
                {(editable ? names : ['Numbered', 'Unnumbered', 'Size pending']).map((name, k) => (
                  <button
                    className={'tab tab' + k}
                    key={name}
                    onClick={() => setCategory(k)}
                    aria-pressed={category === k}
                  >
                    {name}
                    <strong>{groups[k].length}</strong>
                  </button>
                ))}
              </div>
              <p className="definition">
                {editable
                  ? [
                      areaTable
                        ? 'Each plot number has a matching area in the printed table. Check the original before publishing.'
                        : 'Plot number and both dimensions are present. Check shared edges against the original.',
                      'A number or length comes from the row. A tilde (~) marks an inferred number. Choose a plot to inspect the evidence.',
                      'A number or size is missing. Select an outline to enter details. B codes identify boundaries without a number.',
                      'Your saved edits, including incomplete plots. Select a plot to update or restore it.',
                    ][category]
                  : 'A tilde (~) marks a suggested number. B codes identify unnumbered boundaries.'}
              </p>
              <div className="choices" key={category}>
                {groups[category].length ? (
                  groups[category].map((r) => (
                    <button
                      key={r.row.uid}
                      className={!editable && r.status === 'Sold' ? 'soldChoice' : undefined}
                      onClick={() => show(r.row)}
                      title={
                        (r.label ? 'Plot ' + r.label : 'Boundary ' + r.ref) +
                        (!editable && r.status === 'Sold' ? ' · Sold' : '')
                      }
                    >
                      {r.label || r.ref}
                    </button>
                  ))
                ) : (
                  <small>None</small>
                )}
              </div>
              {editable ? (
                <p className="note">
                  Choose Edit details to save changes. Open Admin to download an editable draft or a
                  customer copy. Customers see suggested numbers marked ~.
                </p>
              ) : (
                <p>Select a plot to see its details. Use # to hide or show numbers.</p>
              )}
              <small>
                Check outlines and dimensions against the source. Heights and landscaping are
                illustrative.
              </small>
            </>
          )}
        </div>
      </dialog>
      {!editable && !sold && interested && current && (
        <InterestDialog
          key={current.row.uid}
          current={current}
          onClose={() => setInterested(false)}
        />
      )}
      {editable && editing && current && (
        <Editor split={layout==='split'} hidden={layout==='original'}
          openOriginal={canCompare ? ()=>changeLayout('original') : null}
          current={current}
          project={project}
          edit={edits[detail.uid]}
          onSave={save}
          onCancel={() => setEditing(false)}
        />
      )}
      {editable && comparing && current && data.reference && (
        <Comparison data={data} current={current} select={show} close={() => setComparing(false)} />
      )}
    </main>
  );
}
createRoot(document.getElementById('root')).render(<App />);
