import { Ic } from "../assets/icons";
const paths = {
  grid: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  users:
    "M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M14 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M17 4a4 4 0 0 1 0 7 M18 15a4 4 0 0 1 3 4v2",
  calendar: "M4 5h16v16H4z M8 2v6 M16 2v6 M4 11h16",
  layers: "m12 3 10 5-10 5-10-5z M2 12l10 5 10-5 M2 16l10 5 10-5",
  settings:
    "M3 6h10m5 0h3 M3 12h2m5 0h11 M3 18h9m5 0h4 M13 3v6 M7 9v6 M15 15v6",
  file: "M5 2h9l5 5v15H5z M14 2v6h5 M8 12h8 M8 16h6",
  book: "M3 4h7l2 2 2-2h7v15h-7l-2 2-2-2H3z M12 6v14",
};
export function Icon({ name, size = 19 }) {
  const Existing = Ic[name];
  return (
    <span aria-hidden="true" className="icon">
      {Existing ? (
        <Existing size={size} />
      ) : (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinejoin="round"
          strokeLinecap="round"
        >
          <path d={paths[name] || paths.file} />
        </svg>
      )}
    </span>
  );
}
export function Button({ children, icon, primary = false, ...props }) {
  return (
    <button
      type="button"
      className={primary ? "btn primary" : "btn"}
      title={props.title ?? (!children ? props["aria-label"] : undefined)}
      {...props}
    >
      {icon && <Icon name={icon} size={16} />} {children}
    </button>
  );
}
export function MoreActions({ label, children }) {
  const id = React.useId();
  return (
    <span className="more-actions">
      <button type="button" className="btn" title={label} aria-label={label} popovertarget={id}>⋯</button>
      <div id={id} popover="auto" className="action-popover" role="group" aria-label={label}
        onClick={(event) => {
          if (event.target.closest("button:not(:disabled)")) event.currentTarget.hidePopover();
        }}>
        {children}
      </div>
    </span>
  );
}

export function TableRegion({ label, children }) {
  return <div className="table-region" role="region" aria-label={label} tabIndex={0}>{children}</div>;
}
export function Badge({ children, tone = "" }) {
  return (
    <span className={"badge " + tone}>
      <i />
      {children}
    </span>
  );
}
export function Empty({ icon = "folder", title, children }) {
  return (
    <div className="empty">
      <span className="tile">
        <Icon name={icon} size={26} />
      </span>
      <strong>{title}</strong>
      {children && <p>{children}</p>}
    </div>
  );
}
export function Modal({ title, close, children, footer, className }) {
  const ref = React.useRef(null);
  React.useEffect(() => {
    const d = ref.current;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={className}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      aria-label={title}
    >
      <div className="row">
        <h2>{title}</h2>
        <Button aria-label="Đóng" icon="x" onClick={close} />
      </div>
      {children}
      {footer && <footer className="dialog-footer actions">{footer}</footer>}
    </dialog>
  );
}
export function Field({ label, children }) {
  const labelId = React.useId();
  return (
    <label className="field">
      <span id={labelId}>{label}</span>
      {React.cloneElement(children, { "aria-labelledby": labelId })}
    </label>
  );
}
export function Search({ value, onChange, label }) {
  return (
    <label className="search">
      <Icon name="search" size={17} />
      <input
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}
export function Intro({ title, detail, children }) {
  return (
    <div className="intro row">
      <div>
        <h1>{title}</h1>
        {detail && <p>{detail}</p>}
      </div>
      {children && <div className="actions">{children}</div>}
    </div>
  );
}
export function Panel({ title, action, children }) {
  return (
    <section className="panel">
      <div className="row panelhead">
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}
export function Toast({ text, close }) {
  const toast = (
    <div role="alert" className="toast">
      <Icon name="alert" />
      {text}
      <Button aria-label="Đóng thông báo" icon="x" onClick={close} />
    </div>
  );
  return ReactDOM.createPortal(
    toast,
    document.querySelector("dialog[open]") || document.body,
  );
}
