import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { ThemeProvider } from "@/components/theme-provider";
import { SettingsProvider } from "@/components/settings-provider";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "SlashStudio",
  description: "Self-hosted multimodal AI chat and media studio",
};

const themeInitScript = `(function(){try{var k="slashstudio-theme";var t=localStorage.getItem(k);var m=document.querySelector('meta[name="color-scheme"]');var d=document.documentElement;var s=window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";if(t==="dark"||t==="light"){if(m)m.setAttribute("content",t);d.classList.remove("light","dark");d.classList.add(t);}else{if(m)m.setAttribute("content","light dark");d.classList.remove("light","dark");d.classList.add(s);}var raw=localStorage.getItem("slashstudio-settings");var p=raw?JSON.parse(raw):null;var den=p&&p.layoutDensity==="compact"?"compact":"comfortable";var rm=p&&p.reducedMotion==="on"?"true":p&&p.reducedMotion==="off"?"false":String(window.matchMedia("(prefers-reduced-motion: reduce)").matches);var fs=p&&(p.fontScale===14||p.fontScale===15||p.fontScale===17)?p.fontScale:15;d.dataset.density=den;d.dataset.reducedMotion=rm;d.style.setProperty("--slash-font-size",fs+"px");}catch(e){}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${jetbrainsMono.variable}`}
      suppressHydrationWarning
    >
      <head>
        <meta name="color-scheme" content="light dark" />
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="font-sans antialiased bg-background text-foreground">
        <ThemeProvider>
          <SettingsProvider>{children}</SettingsProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
