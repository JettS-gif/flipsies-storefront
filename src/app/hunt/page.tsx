import { redirect } from 'next/navigation';

// The radio scavenger hunt ran Saturday 2026-11-21 and is over. Printed flyers
// and radio mentions still point here, so send them to the home page instead of
// a 404. The official rules stay at /hunt/rules (unlinked, noindex) for anyone
// checking how the winner was decided.
export default function HuntPage() {
  redirect('/');
}
