import Link from "next/link";

export function Brand() {
  return (
    <Link href="/" className="brand" aria-label="Genie by Twiggy, home">
      <svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true"><path d="M16 29V13M16 19c-7 0-9-5-9-11 7 0 9 5 9 11Zm0-4c0-6 3-10 9-10 0 6-3 10-9 10Z" /></svg>
      <span>Genie</span><small>by Twiggy</small>
    </Link>
  );
}
