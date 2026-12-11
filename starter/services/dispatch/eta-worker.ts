import type { Location } from '../../lib/types.ts';
import { travelSecondsVia } from './eta.ts';

export interface EtaJob {
  candidates: { courierId: string; location: Location }[];
  restaurant: Location;
  delivery: Location;
}

export default function etas(job: EtaJob) {
  return job.candidates.map((c) => ({
    courierId: c.courierId,
    etaSeconds: travelSecondsVia(c.location, job.restaurant, job.delivery),
  }));
}