/**
 * Audit en lecture seule. Exécution : npx tsx src/scripts/audit/chiffres.ts
 * Fournir dans l'environnement SUPABASE_URL et SUPABASE_ANON_KEY (ou leurs
 * équivalents NEXT_PUBLIC_*). Le rapport contient uniquement des données publiques.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { XMLParser } from "fast-xml-parser";

const series = {
  eco_croissance: "011794844",
  eco_inflation: "011812232",
  eco_chomage: "001688527",
  eco_dette: "010777608",
  fin_dette_md: "010777616",
};
const eurostatSeries: Record<string, [dataset: string, filters: string, factor?: number, decimals?: number, geo?: string, denominator?: string]> = {
  // Enjeux du site (4021568a), lecture indépendante par territoire.
  cli_ges: ["env_air_gge", "unit=MIO_T&airpol=GHG&src_crf=TOTX4_MEMO"],
  cli_ges_hab: ["sdg_13_10", "unit=T_HAB&src_crf=TOTX4_MEMO"],
  cli_transport: ["env_air_gge", "unit=MIO_T&airpol=GHG&src_crf=CRF1A3"],
  cli_agri: ["env_air_gge", "unit=MIO_T&airpol=GHG&src_crf=CRF3"],
  cli_industrie: ["env_air_gge", "unit=MIO_T&airpol=GHG&src_crf=CRF1A2"],
  cli_batiments: ["env_air_gge", "unit=MIO_T&airpol=GHG&src_crf=CRF1A4B"],
  env_recyclage: ["sdg_11_60", ""],
  ene_renouv_finale: ["nrg_ind_ren", "unit=PC&nrg_bal=REN"],
  ene_dependance: ["nrg_ind_id", "unit=PC&siec=TOTAL"],
  ene_conso: ["nrg_ind_eff", "unit=MTOE&nrg_bal=FEC_EED"],
  ene_prix_elec: ["nrg_pc_204", "currency=EUR&tax=I_TAX&nrg_cons=KWH2500-4999", 1, 3],
  tra_ve_neuves: ["road_eqr_zev", "unit=PC&mot_nrg=ELC&vehicle=CAR"],
  tra_train: ["tran_hv_psmod", "unit=PC&vehicle=TRN"],
  tra_tues: ["sdg_11_40", "unit=RT&tra_infr=TOTAL"],
  san_depense: ["hlth_sha11_hf", "unit=PC_GDP&icha11_hf=TOT_HF"],
  san_reste: ["hlth_sha11_hf", "unit=PC_CHE&icha11_hf=HF3"],
  san_lits: ["hlth_rs_bds1", "unit=P_HTHAB&facility=HBEDT&hlthcare=TOTAL", 1, 0],
  san_vie: ["demo_mlexpec", "unit=YR&sex=T&age=Y_LT1"],
  san_mort_infantile: ["demo_minfind", "indic_de=INFMORRT"],
  san_renoncement: ["sdg_03_60", "sex=T"],
  san_depense_pub: ["gov_10a_exp", "unit=PC_GDP&sector=S13&cofog99=GF07&na_item=TE"],
  edu_decrochage: ["edat_lfse_14", "unit=PC&sex=T&wstatus=POP&age=Y18-24"],
  edu_superieur: ["edat_lfse_03", "unit=PC&sex=T&age=Y25-34&isced11=ED5-8"],
  edu_neet: ["edat_lfse_20", "unit=PC&sex=T&age=Y15-29&wstatus=NEMP&training=NO_FE_NO_NFE"],
  edu_depense: ["gov_10a_exp", "unit=PC_GDP&sector=S13&cofog99=GF09&na_item=TE"],
  emp_taux: ["lfsi_emp_a", "unit=PC_POP&indic_em=EMP_LFS&sex=T&age=Y20-64"],
  emp_jeunes: ["une_rt_a", "unit=PC_ACT&sex=T&age=Y15-24"],
  emp_longue: ["une_ltu_a", "unit=PC_ACT&sex=T&age=Y15-74&indic_em=LTU"],
  emp_heures: ["lfsa_ewhun2", "unit=HR&sex=T&worktime=TOTAL&age=Y20-64&wstatus=EMP&nace_r2=TOTAL"],
  emp_carriere: ["lfsi_dwl_a", "sex=T"],
  pa_smic: ["earn_mw_cur", "currency=EUR", 1, 0],
  pa_smic_moyen: ["earn_mw_avgr2", "nace_r2=B-S&indic_se=MMW_MEAN_ME_PP"],
  pa_pauvrete: ["ilc_li02", "unit=PC&sex=T&age=TOTAL&statinfo=MED_EI&rskpovth=B_60"],
  pa_privation: ["ilc_mdsd11", "unit=PC&sex=T&age=TOTAL"],
  pa_inegalites: ["ilc_di12", "statinfo=GINI_HND&age=TOTAL"],
  pa_niveau: ["sdg_08_10", "unit=CLV20_EUR_HAB&na_item=B1GQ", 1, 0],
  pa_alimentation: ["prc_hicp_aind", "unit=RCH_A_AVG&coicop=CP01"],
  fin_deficit: ["gov_10dd_edpt1", "unit=PC_GDP&sector=S13&na_item=B9"],
  fin_interets: ["gov_10dd_edpt1", "unit=PC_GDP&sector=S13&na_item=D41PAY"],
  fin_prelevements: ["gov_10a_taxag", "unit=PC_GDP&sector=S13_S212&na_item=D2_D5_D91_D61_M_D995"],
  fin_cotisations: ["gov_10a_taxag", "unit=PC_GDP&sector=S13_S212&na_item=D61"],
  fin_production: ["gov_10a_taxag", "unit=PC_GDP&sector=S13_S212&na_item=D29"],
  fin_protection: ["gov_10a_exp", "unit=PC_GDP&sector=S13&cofog99=GF10&na_item=TE"],
  log_proprietaires: ["ilc_lvho02", "tenure=OWN&rskpovth=TOTAL&hhcomp=TOTAL&unit=PC"],
  log_surcharge: ["ilc_lvho07a", "sex=T&age=TOTAL&rskpovth=TOTAL&unit=PC"],
  log_surpeuplement: ["ilc_lvho05a", "sex=T&age=TOTAL&rskpovth=TOTAL&unit=PC"],
  log_prix: ["prc_hpi_a", "purchase=TOTAL&unit=RCH_A_AVG"],
  log_depense: ["gov_10a_exp", "unit=PC_GDP&sector=S13&cofog99=GF06&na_item=TE"],
  agr_bio: ["org_cropar", "unit=PC_UAA&agprdmet=TOTAL&crops=UAAXK0000"],
  agr_pesticides: ["aei_fm_salpest09", "unit=KG&pesticid=TOTAL", 0.001, 0],
  agr_revenu: ["sdg_02_20", "unit=CLV_I20", 1, 0],
  agr_fermes: ["ef_m_farmleg", "statinfo=TOTAL&leg_form=TOTAL&farmtype=TOTAL&so_eur=TOTAL&uaarea=TOTAL&unit=HLD", 1, 0],
  jus_detenus: ["crim_pris_cap", "indic_cr=PRIS_ACT_CAP&unit=NR", 1, 0],
  jus_places: ["crim_pris_cap", "indic_cr=PRIS_OFF_CAP&unit=NR", 1, 0],
  jus_occupation: ["crim_pris_cap", "indic_cr=PRIS_ACT_CAP&unit=NR", 100, 0, "FR", "indic_cr=PRIS_OFF_CAP&unit=NR"],
  jus_juges: ["crim_just_job", "isco08=OC2612A&sex=T&unit=P_HTHAB"],
  secu_policiers: ["crim_just_job", "isco08=OC5412&sex=T&unit=P_HTHAB", 1, 0],
  secu_homicides_hab: ["crim_off_cat", "iccs=ICCS0101&unit=P_HTHAB", 1, 2],
  secu_depense: ["gov_10a_exp", "unit=PC_GDP&sector=S13&cofog99=GF03&na_item=TE"],
  immi_etrangers: ["migr_pop1ctz", "age=TOTAL&sex=T&unit=NR&citizen=FOR_STLS", 1, 0],
  immi_oqtf: ["migr_eiord", "age=TOTAL&citizen=TOTAL&unit=PER&sex=T", 1, 0],
  immi_retours: ["migr_eirtn", "age=TOTAL&citizen=TOTAL&c_dest=THRD&unit=PER&sex=T", 1, 0],
  def_depense: ["gov_10a_exp", "unit=PC_GDP&sector=S13&cofog99=GF02&na_item=TE"],
  def_montant: ["gov_10a_exp", "unit=MIO_EUR&sector=S13&cofog99=GF02&na_item=TE", 0.001],
  eur_contribution: ["gov_10a_main", "unit=MIO_EUR&sector=S13&na_item=D76PAY", 0.001],
  eur_aide: ["sdg_17_10", "unit=PC_GNI&partner=ODA", 1, 2],
  ind_industrie: ["nama_10_a10", "unit=PC_TOT&na_item=B1G&nace_r2=C"],
  ind_commerce: ["bop_gdp6_q", "freq=A&bop_item=G&stk_flow=BAL&partner=WRL_REST&s_adj=NSA&unit=PC_GDP"],
  ind_recherche: ["rd_e_gerdtot", "unit=PC_GDP&sectperf=TOTAL", 1, 2],
  ind_numerique: ["isoc_sk_dskl_i21", "ind_type=IND_TOTAL&indic_is=I_DSK2_BAB&unit=PC_IND"],
  ind_internet: ["isoc_ci_in_h", "unit=PC_HH&hhtyp=TOTAL"],
  soc_salaires: ["earn_gr_gpgr2", "unit=PC&nace_r2=B-S_X_O"],
  soc_naissances: ["demo_gind", "indic_de=LBIRTH", 1, 0],
  soc_fecondite: ["demo_find", "indic_de=TOTFERRT", 1, 2],
  soc_ages: ["demo_pjanind", "indic_de=PC_Y65_MAX"],
  ins_femmes: ["sdg_05_50", "org_inst=PARL_NAT"],
  ins_corruption: ["sdg_16_50", "", 1, 0],
  cul_depense: ["gov_10a_exp", "unit=PC_GDP&sector=S13&cofog99=GF08&na_item=TE"],
  cul_emploi: ["cult_emp_sex", "unit=PC_EMP&sex=T"],
  om_chomage_guadeloupe: ["lfst_r_lfu3rt", "unit=PC&sex=T&age=Y15-74&isced11=TOTAL", 1, 1, "FRY1"],
  om_pib_guadeloupe: ["nama_10r_2gdp", "unit=PPS_HAB_EU27_2020", 1, 0, "FRY1"],
  om_chomage_martinique: ["lfst_r_lfu3rt", "unit=PC&sex=T&age=Y15-74&isced11=TOTAL", 1, 1, "FRY2"],
  om_pib_martinique: ["nama_10r_2gdp", "unit=PPS_HAB_EU27_2020", 1, 0, "FRY2"],
  om_chomage_guyane: ["lfst_r_lfu3rt", "unit=PC&sex=T&age=Y15-74&isced11=TOTAL", 1, 1, "FRY3"],
  om_pib_guyane: ["nama_10r_2gdp", "unit=PPS_HAB_EU27_2020", 1, 0, "FRY3"],
  om_chomage_reunion: ["lfst_r_lfu3rt", "unit=PC&sex=T&age=Y15-74&isced11=TOTAL", 1, 1, "FRY4"],
  om_pib_reunion: ["nama_10r_2gdp", "unit=PPS_HAB_EU27_2020", 1, 0, "FRY4"],
  om_chomage_mayotte: ["lfst_r_lfu3rt", "unit=PC&sex=T&age=Y15-74&isced11=TOTAL", 1, 1, "FRY5"],
  om_pib_mayotte: ["nama_10r_2gdp", "unit=PPS_HAB_EU27_2020", 1, 0, "FRY5"],
  eu_dette: ["gov_10dd_edpt1", "na_item=GD&sector=S13&unit=PC_GDP"],
  eu_depense: ["gov_10a_main", "na_item=TE&sector=S13&unit=PC_GDP"],
  eu_prelevements: ["gov_10a_main", "na_item=TR&sector=S13&unit=PC_GDP"],
  eu_chomage: ["une_rt_a", "unit=PC_ACT&sex=T&age=Y15-74"],
  immi_titres: ["migr_resfirst", "citizen=TOTAL&reason=TOTAL&duration=TOTAL"],
  immi_asile: ["migr_asyappctza", "citizen=TOTAL&applicant=TOTAL&sex=T&age=TOTAL&unit=PER"],
  retr_dependance: ["demo_pjanind", "indic_de=OLDDEP3"],
  retr_emploi_seniors: ["lfsi_emp_a", "sex=T&age=Y55-64&unit=PC_POP&indic_em=EMP_LFS"],
  retr_depenses: ["gov_10a_exp", "na_item=TE&sector=S13&unit=PC_GDP&cofog99=GF1002"],
  retr_niveau_vie: ["ilc_pnp2", "sex=T&age=Y_GE65&statinfo=R_MED_I", 100],
};
const indicatorsWorkflow = "politique-pour-tous/update-indicators.yml";

type Schedule = { hour: number; minute: number; weekday?: number; day?: number };
type FreshnessCheck = {
  table: string;
  workflow: string;
  schedule: Schedule[];
};

const indicatorSchedule = [{ hour: 7, minute: 15 }, { hour: 15, minute: 15 }];
const localFinancesSchedule = [{ weekday: 3, hour: 3, minute: 40 }];
const checks: FreshnessCheck[] = [
  { table: "commune_finances", workflow: "commune-finances-sync.yml", schedule: localFinancesSchedule },
  { table: "department_finances", workflow: "commune-finances-sync.yml", schedule: localFinancesSchedule },
  { table: "region_finances", workflow: "regions-finances-sync.yml", schedule: [{ day: 1, hour: 4, minute: 30 }] },
  { table: "itdd_indicators", workflow: "itdd-sync.yml", schedule: [{ day: 5, hour: 3, minute: 40 }] },
];

const hourMs = 3_600_000;
const now = Date.now();
let alert = false;
function warn(message: string) {
  alert = true;
  console.log(message);
}

function checkFreshness(label: string, updatedAt: string | null, schedule: Schedule[]) {
  // Marge d'une heure pour les délais Actions et l'exécution du workflow.
  const cutoff = now - hourMs;
  const day = new Date(cutoff);
  let expected = 0;
  for (let offset = 0; offset < 32 && !expected; offset++) {
    for (const slot of schedule) {
      if (slot.weekday !== undefined && slot.weekday !== day.getUTCDay()) continue;
      if (slot.day !== undefined && slot.day !== day.getUTCDate()) continue;
      const run = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), slot.hour, slot.minute);
      if (run <= cutoff) expected = Math.max(expected, run);
    }
    day.setUTCDate(day.getUTCDate() - 1);
  }
  const timestamp = Date.parse(updatedAt ?? "");
  if (!Number.isFinite(timestamp) || timestamp > now) {
    warn(`Fraîcheur indéterminée — ${label} : horodatage absent ou invalide`);
  } else if (timestamp < expected) {
    warn(`Collecte à vérifier — ${label} : ${updatedAt}, passage attendu depuis ${new Date(expected).toISOString()}`);
  } else {
    console.log(`Collecte à jour — ${label} : ${updatedAt}`);
  }
}

type Observation = { period: string; value: number };

async function officialObservations() {
  const ids = Object.values(series).join("+");
  const response = await fetch(`https://bdm.insee.fr/series/sdmx/data/SERIES_BDM/${ids}?lastNObservations=1`, {
    headers: { Accept: "application/vnd.sdmx.structurespecificdata+xml;version=2.1" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "",
    removeNSPrefix: true,
    isArray: name => name === "Series" || name === "Obs",
  });
  const result = new Map<string, Observation>();
  for (const row of parser.parse(await response.text())?.StructureSpecificData?.DataSet?.Series ?? []) {
    const obs = row.Obs?.[0];
    const value = Number(obs?.OBS_VALUE);
    if (obs?.TIME_PERIOD && String(obs.OBS_VALUE ?? "").trim() && Number.isFinite(value)) {
      result.set(row.IDBANK, { period: String(obs.TIME_PERIOD), value });
    }
  }
  if (!result.size) throw new Error("aucune observation exploitable");
  return result;
}

async function eurostatHistory(dataset: string, filters: string, geo = "FR"): Promise<Observation[]> {
  const url = `https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/${dataset}?format=JSON&geo=${geo}&lastTimePeriod=10&${filters}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = await response.json();
  const timeIndex = (data.dimension?.time?.category?.index ?? {}) as Record<string, number>;
  // Les autres dimensions doivent être réduites à une seule modalité.
  if (!Array.isArray(data.id) || !Array.isArray(data.size) || data.id.length !== data.size.length
      || !data.id.includes("time") || data.id.some((id: string, index: number) => id !== "time" && data.size[index] !== 1)) {
    throw new Error("dimensions inattendues");
  }
  return Object.keys(timeIndex).sort().reverse().flatMap(period => {
    const value = data.value?.[timeIndex[period]];
    return typeof value === "number" && Number.isFinite(value) ? [{ period, value }] : [];
  });
}

const foreignBornCode = "immi_nes_etranger";

async function foreignBornShare(): Promise<Observation> {
  const dataset = "migr_pop3ctb";
  const filters = "sex=T&age=TOTAL&unit=NR";
  const [foreignBorn, population] = await Promise.all([
    eurostatHistory(dataset, `${filters}&c_birth=FOR`),
    eurostatHistory(dataset, `${filters}&c_birth=TOTAL`),
  ]);
  const totals = new Map(population.map(({ period, value }) => [period, value]));
  for (const { period, value } of foreignBorn) {
    const total = totals.get(period);
    if (total !== undefined && total > 0) {
      return { period, value: Number((100 * value / total).toFixed(1)) };
    }
  }
  throw new Error("aucune période commune avec une population totale positive");
}

async function eurostatObservations() {
  const results = new Map<string, Observation>();
  const queue = Object.entries(eurostatSeries);
  async function check([code, [dataset, filters, factor = 1, decimals = 1, geo = "FR", denominator]]: typeof queue[number]) {
    try {
      const history = await eurostatHistory(dataset, filters, geo);
      const divisors = denominator ? new Map((await eurostatHistory(dataset, denominator, geo)).map(p => [p.period, p.value])) : null;
      const latest = history.find(p => !divisors || divisors.get(p.period));
      if (latest) {
        const rounded = Number((latest.value / (divisors?.get(latest.period) ?? 1) * factor).toFixed(decimals));
        results.set(code, { period: latest.period, value: rounded });
        console.log(`indicators.${code} — Eurostat ${dataset} : ${rounded} (${latest.period})`);
        return;
      }
      throw new Error("aucune valeur française exploitable");
    } catch (error) {
      warn(`indicators.${code} — Eurostat ${dataset} indisponible (${(error as Error).message})`);
    }
  }
  // Limiter les appels simultanés, y compris pour les ratios.
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let item; (item = queue.shift()); ) await check(item);
  }));
  await foreignBornShare().then(observation => {
    results.set(foreignBornCode, observation);
    console.log(`indicators.${foreignBornCode} — Eurostat migr_pop3ctb : ${observation.value} % (${observation.period})`);
  }).catch((error: Error) => {
    warn(`indicators.${foreignBornCode} — Eurostat migr_pop3ctb indisponible (${error.message})`);
  });
  return results;
}

const educationDatasets = [
  {
    dataset: "fr-en-ecoles-effectifs-nb_classes",
    pupils: "nombre_total_eleves",
    classes: "nombre_total_classes",
    code: "edu_eleves_1d",
  },
  {
    dataset: "fr-en-college-effectifs-niveau-sexe-lv",
    pupils: "nombre_eleves_total",
    code: "edu_eleves_college",
  },
  {
    dataset: "fr-en-lycee_gt-effectifs-niveau-sexe-lv",
    pupils: "nombre_d_eleves",
    code: "edu_eleves_lycee",
  },
];
const classSizeCode = "edu_taille_classe";
const educationCodes = new Set([...educationDatasets.map(source => source.code), classSizeCode]);

async function educationObservations(): Promise<Map<string, Observation>> {
  const observations = new Map<string, Observation>();
  await Promise.all(educationDatasets.map(async ({ dataset, pupils, classes, code }) => {
    try {
      const select = [`sum(${pupils}) as eleves`];
      if (classes) select.push(`sum(${classes}) as classes`);
      const query = new URLSearchParams({
        select: select.join(","),
        group_by: "rentree_scolaire as an",
        order_by: "an desc",
        limit: "40",
      });
      const response = await fetch(
        `https://data.education.gouv.fr/api/explore/v2.1/catalog/datasets/${dataset}/records?${query}`,
        { signal: AbortSignal.timeout(20_000) },
      );
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json() as { results: { an: string; eleves: number; classes: number }[] };
      const latest = data.results.find(row =>
        /^\d{4}(?:$|-)/.test(row.an) && Number.isFinite(row.eleves) && row.eleves > 0 &&
        (!classes || (Number.isFinite(row.classes) && row.classes > 0)),
      );
      if (!latest) throw new Error("aucune rentrée exploitable");
      const period = latest.an.slice(0, 4);
      observations.set(code, { period, value: latest.eleves });
      if (classes) {
        observations.set(classSizeCode, { period, value: Number((latest.eleves / latest.classes).toFixed(1)) });
      }
    } catch (error) {
      warn(`DEPP ${dataset} — lecture indisponible (${(error as Error).message})`);
    }
  }));
  return observations;
}

const electricityCodes = ["ene_nucleaire", "ene_renouvelable", "ene_fossile", "ene_co2"];

async function electricityObservations(): Promise<Map<string, Observation>> {
  const endpoint = "https://odre.opendatasoft.com/api/explore/v2.1/catalog/datasets/eco2mix-national-cons-def/records";
  async function records<T>(params: Record<string, string>): Promise<T[]> {
    const response = await fetch(`${endpoint}?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json() as { results: T[] };
    return data.results;
  }

  const [last] = await records<{ date_heure: string }>({
    select: "date_heure",
    where: "nucleaire is not null",
    order_by: "date_heure desc",
    limit: "1",
  });
  const period = last?.date_heure.slice(0, 10);
  const end = Date.parse(period ?? "");
  if (!Number.isFinite(end)) throw new Error("date de fin indisponible");
  const start = new Date(end - 365 * 24 * hourMs).toISOString().slice(0, 10);
  const fields = ["nucleaire", "eolien", "solaire", "hydraulique", "bioenergies", "gaz", "charbon", "fioul"] as const;
  const [mix] = await records<Record<typeof fields[number] | "co2", number>>({
    select: [...fields.map(field => `sum(${field}) as ${field}`), "avg(taux_co2) as co2"].join(","),
    where: `date_heure >= date'${start}'`,
  });
  if (!mix || ![...fields.map(field => mix[field]), mix.co2].every(Number.isFinite)) {
    throw new Error("agrégat incomplet");
  }
  const total = fields.reduce((sum, field) => sum + mix[field], 0);
  if (total <= 0) throw new Error("production totale invalide");
  const renewable = mix.eolien + mix.solaire + mix.hydraulique + mix.bioenergies;
  const fossil = mix.gaz + mix.charbon + mix.fioul;
  const values = [mix.nucleaire / total * 100, renewable / total * 100, fossil / total * 100, mix.co2];
  return new Map(electricityCodes.map((code, index) => [code, { period, value: Number(values[index].toFixed(1)) }]));
}

const securityLabels = new Map([
  ["Violences sexuelles", "secu_sexuelles"],
  ["Violences physiques hors cadre familial", "secu_coups"],
  ["Vols violents sans arme", "secu_vols_violents"],
  ["Escroqueries et fraudes aux moyens de paiement", "secu_escroqueries"],
  ["Homicides", "secu_homicides"],
  ["Violences physiques intrafamiliales", "secu_intrafamiliales"],
  ["Cambriolages de logement", "secu_cambriolages"],
  ["Trafic de stupéfiants", "secu_stupefiants"],
]);

// Même périmètre que le site : la somme régionale et le total national peuvent différer.
async function securityObservations() {
  const signal = AbortSignal.timeout(20000);
  const meta = await fetch("https://www.data.gouv.fr/api/1/datasets/621df2954fa5a3b5a023e23c/", { signal });
  if (!meta.ok) throw new Error("catalogue indisponible");
  const { resources } = await meta.json() as { resources: { title: string; format: string; url: string }[] };
  const url = resources.find(r => r.title.startsWith("REG - ") && r.format === "csv")?.url;
  if (!url?.startsWith("https://static.data.gouv.fr/resources/")) throw new Error("CSV régional absent");
  const csv = await fetch(url, { signal, redirect: "error" });
  if (!csv.ok) throw new Error("CSV indisponible");
  const [header, ...lines] = (await csv.text()).trim().replaceAll('"', '').split(/\r?\n/);
  const columns = header.split(";");
  const [region, year, label, count] = ["Code_region", "annee", "indicateur", "nombre"].map(c => columns.indexOf(c));
  if (Math.min(region, year, label, count) < 0) throw new Error("colonnes absentes");
  const rows = lines.map(line => line.split(";"));
  const period = rows.reduce((p, r) => /^\d{4}$/.test(r[year]) && r[year] > p ? r[year] : p, "");
  const result = new Map<string, Observation>();
  for (const [name, code] of securityLabels) {
    const seen = new Set<string>();
    let value = 0;
    for (const row of rows) {
      if (row[year] !== period || row[label] !== name) continue;
      if (!row[region] || seen.has(row[region]) || !/^\d+$/.test(row[count])) throw new Error("ligne invalide ou dupliquée");
      seen.add(row[region]);
      value += Number(row[count]);
    }
    if (seen.size === 18) result.set(code, { period, value });
  }
  return result;
}

const migrationCodes = ["immi_immigres", "immi_naturalises", "immi_origine_afrique", "immi_entrees"];
async function migrationObservations() {
  const response = await fetch("https://www.insee.fr/fr/statistiques/3633212", { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error("HTTP " + response.status);
  const text = (await response.text()).replace(/<[^>]+>/g, " ").replace(/&nbsp;|\s/g, " ").replace(/ +/g, " ");
  const share = text.match(/En (20\d\d), [^.!?]{1,80}immigrés vivent en France, soit (\d+,\d+) % de la population totale/i);
  const africa = text.match(/en (20\d\d), (\d+,\d+) % d[’']immigrés vivant en France sont nés en Afrique/i);
  const arrival = text.match(/En (20\d\d), (\d{1,3} \d{3}) immigrés sont entrés en France/i);
  const acquired = text.match(/Immigrés ayant acquis la nationalité française (\d+ \d{3}) [\d,]+ Immigrés de nationalité étrangère \d+ \d{3} [\d,]+ Ensemble immigrés (\d+ \d{3}) (\d+,\d+)/i);
  const result = new Map<string, Observation>();
  const number = (v: string) => Number(v.replace(" ", "").replace(",", "."));
  if (share) result.set("immi_immigres", { period: share[1], value: number(share[2]) });
  if (africa) result.set("immi_origine_afrique", { period: africa[1], value: number(africa[2]) });
  if (arrival) result.set("immi_entrees", { period: arrival[1], value: number(arrival[2]) });
  if (share && acquired && acquired[3] === share[2] && number(acquired[2]) > 0) {
    result.set("immi_naturalises", { period: share[1], value: Number((100 * number(acquired[1]) / number(acquired[2])).toFixed(1)) });
  }
  return result;
}

async function auditIndicators(db: SupabaseClient, official: Map<string, Observation>, eurostat: Map<string, Observation>, education: Map<string, Observation>, electricity: Map<string, Observation>, security: Map<string, Observation>, migration: Map<string, Observation>) {
  const { data: rows, error } = await db.from("indicators")
    .select("code,label,value,unit,period,source,updated_at")
    .order("code");
  if (error || !rows.length) {
    warn(`indicators — inventaire indisponible (${error?.code ?? "aucune ligne visible"})`);
    return;
  }
  const present = new Set(rows.map(row => row.code));
  const eurostatCodes = new Set([...Object.keys(eurostatSeries), foreignBornCode]);
  const expectedCodes = new Set([...Object.keys(series), ...eurostatCodes, ...educationCodes, ...electricityCodes, ...securityLabels.values(), ...migrationCodes]);
  const pending = rows.filter(row => !expectedCodes.has(row.code)).length;
  console.log(`indicators — ${rows.length} lignes visibles, ${pending} sans comparaison automatique`);
  for (const code of expectedCodes) {
    if (!present.has(code)) warn(`indicators.${code} — série attendue absente`);
  }
  for (const row of rows) {
    const id = Object.hasOwn(series, row.code) ? series[row.code as keyof typeof series] : undefined;
    const provider = id || migrationCodes.includes(row.code) ? "INSEE" : eurostatCodes.has(row.code) ? "Eurostat" : educationCodes.has(row.code) ? "DEPP" : electricityCodes.includes(row.code) ? "RTE (ODRE)" : [...securityLabels.values()].includes(row.code) ? "SSMSI" : null;
    const source = id ? official.get(id) : eurostat.get(row.code) ?? education.get(row.code) ?? electricity.get(row.code) ?? security.get(row.code) ?? migration.get(row.code);
    const label = `indicators.${row.code} (${indicatorsWorkflow})`;
    const detail = `${label} — ${row.label} : ${row.value} ${row.unit} (${row.period}), ${row.source}`;
    if (provider === "SSMSI") {
      const expected = row.code === "secu_stupefiants" ? "personnes mises en cause"
        : ["secu_cambriolages", "secu_vols_violents"].includes(row.code) ? "infractions" : "victimes";
      if (row.unit !== expected) warn(`${label} — unité attendue : ${expected}, affichée : ${row.unit}`);
    }
    if (!provider) {
      console.log(`${detail} — comparaison automatique à couvrir`);
    } else if (!source) {
      warn(`${detail} — observation ${provider} indisponible`);
    } else if (row.period !== source.period) {
      warn(`${detail} — période différente de la source ${provider} (${source.period}, ${source.value})`);
    } else if (row.value == null || !Number.isFinite(Number(row.value)) || Math.abs(Number(row.value) - source.value) > 1e-8) {
      warn(`${detail} — valeur ${provider} : ${source.value}`);
    } else {
      console.log(`${detail} — conforme à la source ${provider}`);
    }
    checkFreshness(label, row.updated_at, indicatorSchedule);
  }
}

async function auditTable(db: SupabaseClient, check: FreshnessCheck) {
  const { table, workflow, schedule } = check;
  const { data, error } = await db.from(table).select("updated_at")
    .not("updated_at", "is", null).order("updated_at", { ascending: false }).limit(1).maybeSingle();
  if (error) {
    warn(`${table} (${workflow}) — lecture indisponible (${error.code})`);
    return;
  }
  checkFreshness(`${table} (${workflow}, dernière écriture visible)`, data?.updated_at ?? null, schedule);
}

async function auditSocialHousing(db: SupabaseClient) {
  const label = "territory_indicators.housing_social_share";
  const { readRpls } = await import("../data/sync-rpls.js");
  const { rows } = await readRpls();
  const references = new Map(rows.filter(r => /^(?:R\d{2}|\d{2,3}|2[AB])$/.test(r.code)).map(r => [r.code, r.density]));
  if (references.size < 100 || references.get("01") !== 17.27) {
    warn("SDES — vérifier le périmètre et la densité de référence de l’Ain dans le classeur RPLS 2025");
    return;
  }
  const { data, error } = await db.from("territory_indicators")
    .select("territory_code,reference_year,value,collected_at")
    .eq("indicator_code", "housing_social_share").in("territory_code", [...references.keys()])
    .gte("reference_year", 2025).order("reference_year", { ascending: false }).order("collected_at", { ascending: false });
  if (error) { warn(`${label} — lecture indisponible (${error.code})`); return; }
  for (const [code, density] of references) {
    const row = data.find(r => r.territory_code === code);
    const nom = `${label} (${code}, territorial-sync.yml)`;
    if (!row) { warn(`${nom} — aucune donnée visible depuis 2025`); continue; }
    const detail = `${nom} — ${row.value} % (${row.reference_year})`;
    if (Number(row.reference_year) !== 2025) warn(`${detail}, référence SDES à actualiser`);
    else if (row.value == null || !Number.isFinite(Number(row.value)) || Math.abs(Number(row.value) - density) > 1e-8)
      warn(`${detail}, valeur officielle SDES : ${density} %`);
    else console.log(`${detail}, conforme au SDES`);
    checkFreshness(nom, row.collected_at, [{ weekday: 1, hour: 2, minute: 31 }, { day: 1, hour: 3, minute: 47 }]);
  }
}

async function main() {
  const insee = officialObservations().catch((error: Error) => {
    warn(`INSEE BDM — lecture indisponible (${error.message})`);
    return new Map<string, Observation>();
  });
  const depp = educationObservations();
  const rte = electricityObservations().catch((error: Error) => {
    warn(`RTE (ODRE) — lecture indisponible (${error.message})`);
    return new Map<string, Observation>();
  });
  const ssmsi = securityObservations().catch((error: Error) => {
    warn(`SSMSI — lecture indisponible (${error.message})`);
    return new Map<string, Observation>();
  });
  const population = migrationObservations().catch(async () => {
    await new Promise(resolve => setTimeout(resolve, 2000));
    return migrationObservations().catch((error: Error) => {
      warn(`INSEE migrations — lecture indisponible (${error.message})`);
      return new Map<string, Observation>();
    });
  });
  const [official, eurostat, education, electricity, security, migration] = await Promise.all([insee, eurostatObservations(), depp, rte, ssmsi, population]);
  for (const [code, observation] of education) {
    console.log(`indicators.${code} — DEPP : ${observation.value} (${observation.period})`);
  }
  for (const [code, id] of Object.entries(series)) {
    const point = official.get(id);
    console.log(`indicators.${code} — série INSEE ${id} : ${point ? `${point.value} (${point.period})` : "indisponible"}`);
  }
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    warn("Supabase — URL ou clé publique absente de l’environnement, valeurs stockées et fraîcheur indéterminées.");
    return;
  }
  const db = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(15_000) }) },
  });
  await Promise.all([auditIndicators(db, official, eurostat, education, electricity, security, migration), auditSocialHousing(db), ...checks.map(check => auditTable(db, check))]);
}

main().then(() => { if (alert) process.exitCode = 1; }).catch(() => {
  console.error("Audit interrompu par une erreur inattendue.");
  process.exitCode = 1;
});
