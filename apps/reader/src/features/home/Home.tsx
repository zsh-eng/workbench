import { useAppShellReady } from "@/components/AppShell";
import { HandUnderline } from "@/components/HandUnderline";
import { PenMark } from "@/components/PenMark";
import {
  openInstallSheet,
  useInstallAvailability,
} from "@/features/install/install-offer";
import { useToast } from "@/hooks/use-toast";
import { signInWithGoogle } from "@/lib/sign-in";
import { cn } from "@/lib/utils";
import { useEffect, useLayoutEffect, useState } from "react";
import { Link } from "react-router-dom";
import { LivePage } from "./LivePage";

/** The faces the page sets, loaded before it shows. */
const FACES = [
  '400 82px "EB Garamond"',
  '400 18.5px "Lora"',
  '400 16px "DM Sans"',
  '500 16px "DM Sans"',
  '500 10px "Inter"',
];

/** True once the page's faces have loaded, or failed to. */
function useFacesReady(): boolean {
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    let cancelled = false;
    void Promise.allSettled(FACES.map((face) => document.fonts.load(face)))
      .then(() => document.fonts.ready)
      .then(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return ready;
}

/** A plain text link, as the page's secondary actions are. */
const TEXT_LINK =
  "rounded-sm underline decoration-1 underline-offset-[0.2em] outline-none hover:decoration-2 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

const POINTS = [
  {
    title: "Yours",
    text: "Your books stay on this device. The library opens with no connection.",
  },
  {
    title: "At once",
    text: "Reader is built to have no loading screens. A book opens where you left it.",
  },
  {
    title: "Marked",
    text: "Four inks, your notes, and one place for every passage you kept.",
  },
  {
    title: "With you",
    text: "Sign in, and your place, your marks and your reading time follow you to your other devices.",
  },
];

/**
 * Reader's home page, at the Library's address for a visitor who is not
 * signed in and has no books (Library.tsx). It says what Reader is, opens
 * a book from this device at once, and has a page of a book to mark. Its
 * one action is underlined by the pen, with a hand that points at it.
 */
export function Home({
  onOpenBook,
  importing,
}: {
  /** The Library's own file picker, which adds the book and offers to read it. */
  onOpenBook: () => void;
  importing: boolean;
}) {
  const { toast } = useToast();
  const install = useInstallAvailability();
  useAppShellReady(useFacesReady());

  // Until the page leaves for Google, or the attempt fails. Back from
  // Google through the back/forward cache, the page is as it was left.
  const [signingIn, setSigningIn] = useState(false);
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) setSigningIn(false);
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);
  const signIn = async () => {
    setSigningIn(true);
    try {
      await signInWithGoogle();
    } catch (error) {
      console.error("Error signing in:", error);
      setSigningIn(false);
      toast({
        message: "Couldn’t sign in with Google.",
        variant: "destructive",
      });
    }
  };
  const signInLink = (
    <button
      type="button"
      onClick={signIn}
      disabled={signingIn}
      className={TEXT_LINK}
    >
      Sign in
    </button>
  );

  return (
    <div className="mx-auto flex min-h-svh w-full max-w-[1440px] flex-col text-foreground">
      <header className="flex items-center justify-between px-[22px] py-5 md:px-12 xl:px-16 xl:py-[30px]">
        <div className="flex items-center gap-[7px] xl:gap-[9px]">
          <PenMark mark="icon" strokeWidth={6} className="w-11 xl:w-[58px]" />
          <p className="font-serif text-[24px] leading-none tracking-[-0.01em] xl:text-[30px]">
            Reader
          </p>
        </div>
        <div className="text-[15px]">{signInLink}</div>
      </header>

      <div className="flex flex-col xl:grid xl:grid-cols-[minmax(0,560px)_540px] xl:items-center xl:justify-between xl:gap-[72px] xl:px-16 xl:pt-[34px] xl:pb-[84px]">
        <div className="flex flex-col gap-[22px] px-[22px] pt-7 pb-[38px] md:px-12 md:pt-10 md:pb-12 xl:gap-[30px] xl:p-0">
          <h1 className="font-serif text-[52px] leading-none font-normal tracking-[-0.02em] text-balance md:text-[68px] xl:text-[82px] xl:leading-[0.98]">
            A reader for the books you own.
          </h1>
          <p className="max-w-[470px] text-[17px] leading-normal text-muted-foreground xl:text-[19px]">
            Open an EPUB and read it at once, with no account and no wait. Your
            library works offline.
            <span className="max-md:hidden">
              {" "}
              Your highlights, your notes and your place follow you across
              devices.
            </span>
          </p>
          <div className="flex flex-col gap-2.5 pt-1.5">
            <div className="flex items-center gap-4">
              <PenMark
                mark="manicule"
                strokeWidth={6}
                className="w-[54px] shrink-0 xl:w-[62px] xl:[&>g]:[stroke-width:5.5]"
              />
              <button
                type="button"
                onClick={onOpenBook}
                disabled={importing}
                className="rounded-sm text-[21px] leading-normal font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background disabled:opacity-50 xl:text-2xl"
              >
                <HandUnderline seed="open-a-book">Open a book</HandUnderline>
              </button>
            </div>
            <p className="text-[14.5px] leading-normal text-muted-foreground">
              Choose an EPUB from this device. It stays here.
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-3 md:mx-auto md:w-[540px] xl:mx-0 xl:gap-3.5">
          <LivePage
            className="border-y border-border px-[22px] pt-6 pb-[22px] md:border-x md:px-[62px] md:pt-[30px] md:pb-[26px]"
            captionClassName="px-[22px] md:px-0 md:text-right"
            after={
              <p className="whitespace-nowrap">
                Your own books keep them.{" "}
                <button
                  type="button"
                  onClick={onOpenBook}
                  disabled={importing}
                  className={cn(TEXT_LINK, "text-foreground")}
                >
                  Open a book
                </button>
              </p>
            }
          />
        </div>
      </div>

      <ul className="grid gap-[30px] px-[22px] pt-10 pb-11 md:mx-12 md:grid-cols-2 md:gap-12 md:border-t md:border-border md:px-0 md:pt-14 md:pb-[60px] xl:mx-16 xl:grid-cols-4">
        {POINTS.map(({ title, text }) => (
          <li key={title} className="flex flex-col gap-2">
            <h2 className="font-serif text-[28px] leading-[1.1] font-normal xl:text-[32px]">
              {title}
            </h2>
            <p className="text-[15.5px] leading-normal text-muted-foreground">
              {text}
            </p>
          </li>
        ))}
      </ul>

      <footer className="mx-[22px] mt-auto flex items-center justify-between border-t border-border pt-[22px] pb-[26px] md:mx-12 xl:mx-16 xl:pt-[26px] xl:pb-[30px]">
        <PenMark
          mark="word"
          strokeWidth={3}
          aria-hidden={false}
          role="img"
          aria-label="reader"
          className="w-[120px] xl:w-[150px]"
        />
        <div className="flex items-center gap-7 text-[14px]">
          <Link to="/design" className={TEXT_LINK}>
            Design
          </Link>
          {install.available && (
            <button
              type="button"
              onClick={() => openInstallSheet("menu")}
              className={TEXT_LINK}
            >
              Install Reader
            </button>
          )}
          <div className="max-md:hidden">{signInLink}</div>
        </div>
      </footer>
    </div>
  );
}
