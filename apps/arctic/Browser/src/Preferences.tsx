import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Check, ChevronRight, type LucideIcon } from "lucide-react";
import "./preferences.css";

type RowIcon = { icon: LucideIcon };
export function PreferenceIcon({ icon: Icon }: RowIcon) {
  return (
    <span aria-hidden className="pref-icon">
      <Icon size={19} strokeWidth={1.7} />
    </span>
  );
}

export function ModePicker<T extends string>({
  value,
  values,
  change,
}: {
  value: T;
  values: [T, T, T];
  change: (mode: T) => void;
}) {
  return (
    <Choice
      label="Appearance"
      value={value}
      className="pref-modes"
      onChange={change}
      options={values.map((mode, i) => [
        mode,
        <>
          <span
            aria-hidden
            className="pref-landscape"
            data-light={["sunset", "day", "night"][i]}
          />
          <span>{["Auto", "Light", "Dark"][i]}</span>
          <Check aria-hidden size={16} strokeWidth={2} />
        </>,
      ])}
    />
  );
}

const wide = matchMedia("(min-width: 810px)");
function watchWidth(update: () => void) {
  wide.addEventListener("change", update);
  return () => wide.removeEventListener("change", update);
}
export function PreferencePicker(props: PickerProps) {
  const desktop = useSyncExternalStore(watchWidth, () => wide.matches);
  return desktop ? (
    <div className="pref-inline">
      <h3>{props.title}</h3>
      {props.children(() => {}, true)}
    </div>
  ) : (
    <PreferenceSheet {...props} />
  );
}
type PickerProps = RowIcon & {
  title: string;
  value: ReactNode;
  children: (close: () => void, inline: boolean) => ReactNode;
};

function PreferenceSheet({ title, value, children, icon }: PickerProps) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    if (!open) return;
    const el = dialog.current!;
    el.autofocus = true;
    el.showModal();
    return () => el.close();
  }, [open]);
  const close = () => {
    dialog.current?.close();
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  };
  return (
    <>
      <button
        ref={trigger}
        className="preference-row"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <PreferenceIcon icon={icon} />
        <span className="pref-label">{title}</span>
        <span className="pref-value">{value}</span>
        <ChevronRight aria-hidden size={16} strokeWidth={1.7} />
      </button>
      {open && (
        <dialog
          ref={dialog}
          aria-labelledby={id}
          className="pref-sheet"
          onKeyDown={(e) => {
            if (e.key === "Escape") e.stopPropagation();
          }}
          onCancel={(e) => {
            e.preventDefault();
            close();
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) close();
          }}
        >
          <div>
            <header>
              <h2 id={id}>{title}</h2>
              <button aria-label="Done" onClick={close}>
                Done
              </button>
            </header>
            {children(close, false)}
          </div>
        </dialog>
      )}
    </>
  );
}
export function PreferenceGroup({
  title,
  children,
  caption,
}: {
  title: string;
  children: ReactNode;
  caption?: ReactNode;
}) {
  const id = useId();
  return (
    <section className="preference-section" aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      <div className="preference-group">{children}</div>
      {caption && <p className="preference-caption">{caption}</p>}
    </section>
  );
}

export function SwitchRow({
  label,
  checked,
  change,
  icon,
}: RowIcon & {
  label: string;
  checked: boolean;
  change: (value: boolean) => void;
}) {
  return (
    <label className="preference-row preference-switch">
      <PreferenceIcon icon={icon} />
      <span className="pref-label">{label}</span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(event) => change(event.target.checked)}
      />
    </label>
  );
}

export function ReadingSample({ title }: { title?: string }) {
  return (
    <div className="reading-sample" role="region" aria-label="Reading preview">
      {title && <strong>{title}</strong>}
      <p>The bookshop opened just as it began to rain.</p>
      <p>I went in and stayed for an hour.</p>
    </div>
  );
}

/** A row of options as radio buttons: arrow keys move between them. */
export function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
  className = "segmented",
}: {
  label: string;
  value: T;
  options: [T, ReactNode][];
  onChange: (value: T) => void;
  className?: string;
}) {
  const group = useId();
  return (
    <div className={className} role="radiogroup" aria-label={label}>
      {options.map(([option, content]) => (
        <label key={option}>
          <input
            type="radio"
            name={group}
            value={option}
            checked={value === option}
            onChange={() => onChange(option)}
          />
          {content}
        </label>
      ))}
    </div>
  );
}
