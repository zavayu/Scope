export function Values({ data }: { data: Record<string, unknown> }) {
  return (
    <div className="kv">
      {Object.entries(data).map(([label, value]) => (
        <div key={label}>
          {label}
          <b>{String(value ?? "")}</b>
        </div>
      ))}
    </div>
  );
}
