export function Icon({ name }: { name: "send" | "stop" | "close" | "bolt" | "background" }) {
  const paths = { send: "M3 11.5 21 3l-5.5 18-4.1-7.4L3 11.5Zm8.4 2.1L21 3", stop: "M7 7h10v10H7z", close: "m7 7 10 10m0-10L7 17", bolt: "m13 2-9 12h7l-1 8 10-14h-7z", background: "M4 5h16M4 12h16M4 19h16" };
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d={paths[name]} strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

