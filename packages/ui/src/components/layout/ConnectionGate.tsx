import * as React from 'react';
import { Unplug, WifiOff, type LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { type LostConnection, useLostConnection } from '@/lib/connection';
import './ConnectionGate.css';

const MESSAGES = {
  network: { Icon: WifiOff, key: 'common.no_network' },
  server: { Icon: Unplug, key: 'common.server_unavailable' },
} as const satisfies Record<LostConnection, { Icon: LucideIcon; key: string }>;

/** Shows the app, or only what is out of reach while the connection is lost. */
const ConnectionGate: React.FC<React.PropsWithChildren> = ({ children }) => {
  const { t } = useTranslation();
  const lost = useLostConnection();

  if (lost === null) return children;

  const { Icon, key } = MESSAGES[lost];

  return (
    <div className="connection-gate" role="alert">
      <Icon size={96} strokeWidth={1.5} aria-hidden />
      <p>{t(key)}</p>
    </div>
  );
};

export default ConnectionGate;
