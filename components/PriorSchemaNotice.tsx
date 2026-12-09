import { PRIOR_SCHEMA_NOTICE } from '@/lib/prior-schema';

export default function PriorSchemaNotice() {
  return (
    <aside className="statement-warning" role="alert">
      <strong>Database update required</strong>
      <p>{PRIOR_SCHEMA_NOTICE}</p>
    </aside>
  );
}
