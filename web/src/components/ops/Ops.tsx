import { Capabilities } from './Capabilities.tsx';
import { Registry } from './Registry.tsx';
import { Placeholders } from './Placeholders.tsx';

export function Ops() {
  return (
    <div className="ops">
      <div className="ops-col">
        <Capabilities />
        <Placeholders />
      </div>
      <div className="ops-col">
        <Registry />
      </div>
    </div>
  );
}
