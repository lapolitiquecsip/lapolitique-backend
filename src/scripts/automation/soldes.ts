import "dotenv/config";
import { releverSoldes } from "../../lib/soldes.js";

/** Relève les soldes Treg, DeepSeek et l'état Anthropic (gratuit, sauf un appel minuscule à Claude par jour). Un relevé raté ne bloque jamais la suite. */
const v = await releverSoldes().catch(() => null);
console.log(`Soldes : Treg ${v?.treg ?? "?"} $, DeepSeek ${v?.deepseek ?? "?"} $, Anthropic ${v?.anthropic ?? "?"}.`);
