import test from "node:test";
import assert from "node:assert/strict";
import { actualiserBioDeSecours, normaliserGroupeSenat, partiSenateur } from "../src/lib/groupes-senat.js";
import { GROUPES_PARTIS } from "../src/lib/groupes-partis.js";
test("ODSEN corrige les groupes sans déduire une adhésion", () => {
  assert.equal(partiSenateur("Divers droite", "Les Républicains"), null);
  assert.equal(partiSenateur("Divers centre", "Les Indépendants"), null);
  for (const code of ["Aucun", "UC", "UCI"]) assert.equal(partiSenateur(code, "SER"), "SER");
  for (const parti of ["PS", "LR", "MoDem", null]) assert.equal(partiSenateur(parti, "SER"), parti);
  assert.equal(partiSenateur("DVD", "Aucun"), null);
  assert.equal(partiSenateur("SER", "Aucun"), "SER");
  for (const nuance of ["DVD", "DVC", "DVG", "Divers gauche", "Liste d’union de la gauche"])
    assert.equal(partiSenateur(nuance, "SER"), null);
});

test("anciens et nouveaux scrutins correspondent aux alertes MoDem", () => {
  for (const code of ["UC", "UCI"]) assert.equal(normaliserGroupeSenat(code), GROUPES_PARTIS["les-democrates"].senat?.code);
});

test("seule la phrase de secours est remplacée avec les deux données ODSEN", () => {
  const bio = "Élue en 2026. Son groupe politique et sa commission seront indiqués dès leur constitution.";
  assert.equal(actualiserBioDeSecours(bio, "SER", "Aucune"), bio);
  assert.equal(actualiserBioDeSecours(bio, "Aucun", "commission des lois"), bio);
  const resultat = actualiserBioDeSecours(bio, "UCI", "commission des lois");
  assert.equal(resultat, "Élue en 2026. Groupe politique au Sénat : Union centriste. Commission permanente : Commission des lois.");
  assert.equal(actualiserBioDeSecours(resultat, "NI", "commission des finances"), resultat);
});
