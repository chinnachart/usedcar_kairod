import type { Metadata } from "next";
import "./game.css";

export const metadata: Metadata = {
  title: { absolute: "SagaECO – สมัครบัญชีเกม" },
  robots: { index: false, follow: false },
};

export default function GameLayout({ children }: { children: React.ReactNode }) {
  return <div className="saga-game">{children}</div>;
}
