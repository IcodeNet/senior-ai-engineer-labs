// The preview: the FAQ app on the offline answer service. You do not need to change this file.
import { createRoot } from "react-dom/client";
import { FaqApp } from "./FaqApp.tsx";
import { fakeAnswerFetch } from "./fake.ts";

createRoot(document.getElementById("root")!).render(<FaqApp fetchFn={fakeAnswerFetch({ delayMs: 150 })} />);
