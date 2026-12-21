import { AlertCircle, CheckCircle2, MapPin, RefreshCw, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import type { GeofenceAssessment, LogFix } from '@/lib/log-geofence';

type Props = {
  fix: LogFix | null;
  locating: boolean;
  locationError: string | null;
  onLocate: () => void;
  geofence: GeofenceAssessment;
};

function locationStatus({ fix, locating, locationError, geofence }: Props) {
  if (locating)
    return { icon: RefreshCw, label: 'Checking location…', tone: 'text-muted bg-ink/5' };
  if (locationError)
    return { icon: AlertCircle, label: 'Location unavailable', tone: 'text-bad bg-bad/10' };
  if (!fix)
    return { icon: MapPin, label: 'Location not captured', tone: 'text-muted bg-ink/5' };
  if (geofence.distanceMetres === null || !Number.isFinite(geofence.distanceMetres))
    return { icon: MapPin, label: 'Range unavailable', tone: 'text-muted bg-ink/5' };
  if (geofence.blocked)
    return { icon: XCircle, label: 'Outside range', tone: 'text-bad bg-bad/10' };
  if (geofence.distanceMetres > geofence.radiusMetres)
    // The nominal fix is outside the radius, but its accuracy margin overlaps
    // the fence. Keep the existing check-in tolerance and ask for a better fix.
    return { icon: AlertCircle, label: 'Refresh GPS', tone: 'text-warn bg-warn/10' };
  return { icon: CheckCircle2, label: 'Within range', tone: 'text-ok bg-ok/10' };
}

/** GPS status is a client-side hint; submission is still validated by the server. */
export function LocationCard(props: Props) {
  const { fix, locating, locationError, onLocate } = props;
  const { icon: StatusIcon, label, tone } = locationStatus(props);

  return (
    <Card className="p-4 sm:p-5">
      <h2 className="text-sm font-semibold text-ink">Location</h2>
      <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div
          role="status"
          className={`flex min-w-0 items-center gap-2.5 rounded-xl px-3 py-2.5 ${tone}`}
        >
          <StatusIcon
            size={28}
            strokeWidth={2.5}
            aria-hidden="true"
            className={locating ? 'shrink-0 motion-safe:animate-spin' : 'shrink-0'}
          />
          <span className="text-sm font-semibold">{label}</span>
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={onLocate}
          disabled={locating}
          className="shrink-0"
        >
          {locating ? 'Getting location…' : fix ? 'Refresh location' : 'Get my location'}
        </Button>
      </div>
      {locationError ? (
        <p role="alert" className="mt-2 text-xs font-medium text-bad">
          {locationError}
        </p>
      ) : null}
    </Card>
  );
}
