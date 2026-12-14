"use client";
import { useEffect, useState } from "react";

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

/** Add the portal to the phone's home screen: a button where the browser offers it, and the steps for iPhone. */
export function InstallApp() {
  const [evt, setEvt] = useState<InstallEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setEvt(e as InstallEvent);
    };
    const standalone = window.matchMedia("(display-mode: standalone)").matches;
    setInstalled(standalone);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", () => setInstalled(true));
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);
  if (installed) return <p className="small muted">You're using the Empire Kenya app.</p>;
  return (
    <div className="install">
      {evt && (
        <button
          onClick={async () => {
            await evt.prompt();
            setEvt(null);
          }}
        >
          Add to home screen
        </button>
      )}
      <ul className="small">
        <li>
          <b>iPhone:</b> open this page in Safari, tap Share, then Add to Home Screen.
        </li>
        <li>
          <b>Android:</b> open the browser menu and tap Install app{evt ? ", or use the button" : ""}.
        </li>
      </ul>
    </div>
  );
}
