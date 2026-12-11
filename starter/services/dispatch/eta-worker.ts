import { travelSecondsVia } from "./eta.ts";

export default function etas(job) {
    return job.candidates.map((c) => ({
        courierId: c.courierId,
        etaSecond: travelSecondsVia(c.location, job.restaurant, job.delivery),
    }));
}