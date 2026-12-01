/**
 * All rider-facing copy, in Taglish (`tl`, the default voice) and English
 * (`en`). One dictionary, one `t()`; screens never hardcode a sentence.
 *
 * Keys are dotted `screen.thing` names grouped by screen. `{placeholder}`
 * tokens are filled from `StringVars`. `TL` is the source of truth (its keys
 * define `StringKey`) and `EN` is typed against it, so a missing English key is
 * a `tsc` error; a runtime miss falls back to `tl`, then to the key itself.
 *
 * Values follow a plain-language style: short, concrete,
 * lowercase Filipino loanwords kept where riders actually use them.
 */

/** The two supported voices: Taglish (default) and English. */
export type Locale = 'tl' | 'en';

/** Placeholder values interpolated into `{name}` tokens in a string. */
export type StringVars = Readonly<Record<string, string | number>>;

/** A translate function bound to one locale; `useCopy()` returns this shape. */
export type Translate = (key: string, vars?: StringVars) => string;

const TL = {
  // --- Shell / app chrome ------------------------------------------------
  'app.skipToContent': 'Lumaktaw sa pangunahing nilalaman',
  'app.tagline': 'Community-run na commute map ng Pilipinas',
  'app.communityPortal': 'Isang open-source na commute planner para sa Pilipinas',
  'app.partOf': 'Isang open-source na proyekto',
  'app.install': 'I-install',
  'app.installHint': 'I-install sa home screen',
  'app.installed': 'Naka-install na',
  'app.updateReady': 'May bagong bersyon — i-refresh para gamitin.',
  'app.offlineReady': 'Puwede nang gamitin ang BiyaHey! offline.',
  'app.github': 'GitHub',
  'nav.home': 'Simula',
  'nav.plan': 'Plano',
  'nav.saved': 'Naka-save',
  'nav.data': 'Data',
  'nav.about': 'Tungkol',
  'nav.menu': 'Menu',
  'lang.switch': 'Palitan ang wika',
  'lang.tl': 'Taglish',
  'lang.en': 'English',
  'panel.label': 'Panel ng screen',
  'panel.handle': 'Hilahin ang panel',
  'panel.expand': 'Palakihin ang panel',
  'panel.collapse': 'Paliitin ang panel',
  'panel.full': 'Buong panel',
  'footer.data':
    'OpenStreetMap (ODbL 1.0) · LTFRB fare matrix · LRTA / LRMC / MRT-3 fares',
  'footer.licence': 'MIT · ODbL 1.0 · CC BY 4.0',
  'footer.linkData': 'Pinagmulan ng data',
  'footer.built': 'Ginawa ng komunidad, para sa komunidad.',

  'footer.contribute': 'Mag-ambag ng ruta',

  // --- Contribute (community routes) --------------------------------------
  'contribute.eyebrow': 'Komunidad',
  'contribute.title': 'Ibahagi ang ruta',
  'contribute.intro':
    'May rutang wala pa sa mapa, o may mali sa rutang nakikita mo? Ipadala ito — titignan ng isang maintainer ang ebidensya bago ito lumabas sa app.',
  'contribute.docsLink': 'Paano bineberipika ang mga ruta',
  'contribute.kindLegend': 'Ano ang ipapadala mo?',
  'contribute.kindAdd': 'Bagong ruta',
  'contribute.kindCorrection': 'Pagwawasto sa existing na ruta',
  'contribute.kindHint':
    'Sa pagwawasto, blanko ang field na hindi mo gustong baguhin. Kailangan ng at least isang field na nabago.',
  'contribute.vehicleLegend': 'Ruta',
  'contribute.mode': 'Sasakyan',
  'contribute.modeJeepney': 'Jeepney',
  'contribute.modeUvExpress': 'UV Express',
  'contribute.code': 'Route code',
  'contribute.codeHint': 'LTFRB route number, hal. T101 o C20 (A–Z, 0–9; 2–8 characters).',
  'contribute.codeCorrectionHint': 'Code ng rutang gusto mong iwasto, hal. T101.',
  'contribute.name': 'Pangalan ng ruta',
  'contribute.nameHint': 'Gaya ng nakalathala: "<dulo> - <dulo> via <kalsada>".',
  'contribute.nameCorrectionHint': 'Blanko = huwag baguhin.',
  'contribute.endpointsLegend': 'Mga dulo ng ruta',
  'contribute.endpointFrom': 'Mula sa',
  'contribute.endpointTo': 'Hanggang sa',
  'contribute.viaRoads': 'Mga kalsadang dinadaanan',
  'contribute.viaRoadsHint': 'Isang kalsada bawat linya. Puwedeng blanko kung wala sa ebidensya.',
  'contribute.landmarks': 'Mga stop landmark',
  'contribute.landmarksHint':
    'Isang pangalan bawat linya, sa travel order. Kailangan ng at least dalawa, at dapat tugma sa OSM stop names.',
  'contribute.operator': 'Operator',
  'contribute.operatorHint': 'Gaya ng nakalathala. Blanko = hindi naka-publish.',
  'contribute.headwayPeak': 'Headway, peak (min)',
  'contribute.headwayOffpeak': 'Headway, off-peak (min)',
  'contribute.typicalLength': 'Haba ng ruta (km)',
  'contribute.numberHint': 'Blanko kung wala sa ebidensya. Huwag hulaan.',
  'contribute.evidenceLegend': 'Ebidensya at contributor',
  'contribute.contributor': 'Pangalan o handle',
  'contribute.contributorHint': 'Ito lang ang ipapakita sa registry; walang ibang personal na datos.',
  'contribute.evidenceUrl': 'Ebidensya (https URL)',
  'contribute.evidenceUrlHint':
    'Link sa announcement, photo, o operator post na nagpapatunay ng ruta.',
  'contribute.notes': 'Karagdagang nota',
  'contribute.notesHint':
    'Puwedeng isama ang napansin mong pamasahe. Nirerepaso ito sa published matrix; hindi direktang inilalapat sa app.',
  'contribute.licence': 'Isinusumite ko ito sa public domain sa ilalim ng CC0 1.0.',
  'contribute.licenceHint':
    'Ang mga na-verify na row ay makikita sa app at sa derived na feed. Walang personal na datos na iniimbak ng app.',
  'contribute.submitIssue': 'Buksan ang GitHub issue',
  'contribute.copyYaml': 'Kopyahin ang YAML',
  'contribute.copied': 'Nakopya na.',
  'contribute.downloadYaml': 'I-download ang YAML',
  'contribute.downloaded': 'Na-download ang YAML.',
  'contribute.preview': 'Preview ng isinumite',
  'contribute.previewHint': 'Ito ang eksaktong idadagdag sa registry bilang pending row.',
  'contribute.previewUnavailable':
    'Kumpletuhin muna ang mga field para makita ang preview.',
  'contribute.errorsSummary': '{count} field ang kailangang ayusin.',
  'contribute.error.required': 'Kailangan ito.',
  'contribute.error.format': 'Maling format.',
  'contribute.error.range': 'Dapat positibong numero.',
  'contribute.error.licence': 'Kailangan ang pahintulot sa CC0.',
  'contribute.error.unchanged': 'Pumili ng at least isang field na babaguhin.',
  'contribute.issueOpened': 'Nabuksan ang GitHub issue. I-tsek at i-submit doon.',
  'contribute.copyFailed': 'Hindi makopya. Puwedeng i-download ang YAML.',
  'contribute.buildFailed': 'Hindi mabuo ang YAML. Tsek ang mga field.',
  'contribute.privacyNote':
    'Walang server na iniimbak ang app. Dadaan ang isinumite mo sa GitHub issue at review ng maintainer; kailangan ng GitHub account para mag-submit doon.',
  'contribute.docsHeading': 'Paano ito gumagana',
  'contribute.docsBody':
    'Pendiente ang bawat isinumite. Titingnan ng maintainer ang ebidensya; kapag verified, papasok ito sa data build at lalabas sa app pagkatapos ng feed rebuild. Ang mga di-verified na row ay hindi kailanman lumalabas sa mapa.',

  // --- Contribute: add-route wizard ---------------------------------------
  'contribute.stepperLabel': 'Mga hakbang',
  'contribute.stepSketch': 'Mga hintuan',
  'contribute.stepDetails': 'Detalye',
  'contribute.stepSend': 'Ebidensya',
  'contribute.next': 'Susunod',
  'contribute.sketchTitle': 'Saan nagsisimula at nagtatapos ang ruta?',
  'contribute.sketchIntro':
    'Idagdag ang mga stop sa travel order. Ang unang stop ang simula at ang huling stop ang dulo; makikita agad ang sketch sa mapa.',
  'contribute.sketchLegend':
    'Berdeng pin ang simula, pula ang dulo. Ang dashed na linya ay sketch lang — sinusundan ang mga kalsada kapag posible, pero hindi ito ang eksaktong ruta.',
  'contribute.stopSearchLabel': 'Maghanap ng stop',
  'contribute.stopSearchHint': 'Piliin sa listahan para lumitaw ito sa mapa.',
  'contribute.stopSearchPlaceholder': 'Hal. Cubao',
  'contribute.stopSearchIdle': 'Mag-type para maghanap ng stop.',
  'contribute.stopsRequired': 'Kailangan ng at least dalawang stop — ang simula at ang dulo.',
  'contribute.stopFallbackToggle': 'I-type na lang ang pangalan ng stop',
  'contribute.stopFallbackHint':
    'Kung wala sa search ang terminal, ilagay ang eksaktong pangalan. Hindi ito lalabas sa mapa, pero kasama pa rin ito sa isinumite.',
  'contribute.stopFallbackLabel': 'Pangalan ng stop',
  'contribute.stopFallbackAdd': 'Idagdag ang pangalan',
  'contribute.stopListLabel': 'Mga stop sa travel order',
  'contribute.stopsEmpty': 'Wala pang stop. Maghanap sa itaas para idagdag ang simula.',
  'contribute.stopStart': 'Simula',
  'contribute.stopEnd': 'Dulo',
  'contribute.stopNumber': 'Hinto {index}',
  'contribute.stopMoveUp': 'Igalaw pataas ang {name}',
  'contribute.stopMoveDown': 'Igalaw pababa ang {name}',
  'contribute.stopRemove': 'Alisin ang {name}',
  'contribute.stopUnplaced': 'Wala sa mapa — tiyaking eksakto ang pangalan.',
  'contribute.stopAdded': 'Naidagdag: {name} — {count} na stop sa listahan.',
  'contribute.stopDuplicate': 'Nasa listahan na ang stop na iyon.',
  'contribute.stopLimit': 'Hanggang {count} stop lang ang puwedeng idagdag.',
  'contribute.detailsTitle': 'Detalye ng ruta',
  'contribute.detailsIntro':
    'Isulat ito gaya ng nakalathala sa ebidensya. Huwag hulaan ang walang ebidensya.',
  'contribute.endpointsAutofillHint':
    'Awtomatikong napupuno mula sa unang at huling stop. Baguhin lang kung iba ang sabi ng ebidensya.',
  'contribute.sendTitle': 'Ebidensya at pagpapadala',
  'contribute.sendIntro':
    'Kailangan ng link na nagpapatunay ng ruta. Titingnan ito ng maintainer bago lumabas sa app.',
  'contribute.whatNextHeading': 'Ano ang susunod?',
  'contribute.whatNextBody':
    'Pendiente ang isinumite. Titingnan ng maintainer ang ebidensya; kapag verified, papasok ito sa data build at lalabas pagkatapos ng feed rebuild.',
  'desktop.mapLabel': 'Mapa ng ruta',
  'home.searchPill': 'Saan ka pupunta?',
  'home.planPrompt': 'Plano ng biyahe',
  'home.planPromptBody': 'Pumili ng simula at destinasyon para makita ang mga ruta.',
  'home.recentTitle': 'Mga nakaraang biyahe',
  'home.offlineHint': 'Puwedeng i-install ang BiyaHey! at gamitin kahit walang signal.',

  // --- Shared -------------------------------------------------------------
  'common.back': 'Bumalik',
  'common.retry': 'Subukan ulit',
  'common.cancel': 'Kanselahin',
  'common.close': 'Isara',
  'common.save': 'I-save',
  'common.saved': 'Nai-save',
  'common.delete': 'I-delete',
  'common.open': 'Buksan',
  'common.undo': 'Undo',
  'common.fare': 'Pamasahe',
  'common.estimate': 'Estimate',
  'common.aboutData': 'About data',
  'common.dataSources': 'Pinagmulan ng data',
  'common.offline': 'Offline',
  'common.loading': 'Naglo-load…',

  // --- Home ---------------------------------------------------------------
  'home.sheetLabel': 'Home',
  'home.eyebrow': 'Plano ng biyahe',
  'home.brand': 'BiyaHey!',
  'home.hint': 'Hilahin pataas ang sheet para makapag-plano ng ruta.',
  'home.saved': 'Naka-save at kamakailan',

  // --- Search -------------------------------------------------------------
  'search.placeholder': 'Saan ka pupunta?',
  'search.label': 'Maghanap ng lugar',
  'search.heading': 'Saan papunta?',
  'search.clear': 'Burahin ang search',
  // Trip planner (R89, Option A): /search is a directions form.
  'search.title': 'Plano ng biyahe',
  'search.fromLabel': 'Mula sa',
  'search.toLabel': 'Papunta sa',
  'search.fromPlaceholder': 'Saan ka galing?',
  'search.stopPlaceholder': 'Saan ka hihinto?',
  'search.stopLabel': 'Hintuan {index}',
  'search.addStop': 'Magdagdag ng hintuan',
  'search.removeStop': 'Alisin ang hintuan',
  'search.removeStopIndex': 'Alisin ang hintuan {index}',
  'search.swap': 'Palitan ang mula at papunta',
  'search.useMyLocation': 'Gamitin ang lokasyon ko',
  'search.findRoute': 'Maghanap ng ruta',
  'search.noStops': 'Walang hintuang nakita para sa “{query}”.',
  'search.partialNoStops': 'Walang kumpletong hintuang nakita para sa “{query}”.',
  'search.locateDenied':
    'Hindi pinayagan ang lokasyon. Pumili ng lugar para sa “Mula sa” o subukan ulit.',
  'search.locateUnavailable':
    'Hindi available ang lokasyon sa device na ito. Pumili ng lugar para sa “Mula sa”.',
  'search.locateTimeout':
    'Matagal bago natagpuan ang lokasyon. Subukan ulit o pumili ng lugar para sa “Mula sa”.',
  'search.locateUnsupported':
    'Walang location sa device na ito. Pumili ng lugar para sa “Mula sa”.',
  'search.results': '{count} resulta',
  'search.loading': 'Naghahanap…',
  'search.offline': 'Walang signal — showing saved places',
  'search.error': 'Hindi ma-load ang search. Subukan ulit.',
  'search.idle': 'Mag-type para maghanap ng stops, landmarks, at ruta.',
  'search.noResults': 'Walang resulta para sa “{query}”.',
  'search.partialNoResults': 'Walang kumpletong resulta para sa “{query}”.',
  'search.partialNote': 'Maaaring hindi kumpleto — results may be incomplete.',
  'search.recentsHeading': 'Mga kamakailang hanap',
  'search.savedPlaces': 'Saved places',
  'search.noSavedPlaces':
    'Wala pang naka-save na lugar. I-tap ang “Saved places” para mag-imbak.',
  'group.stops': 'Stops',
  'group.landmarks': 'Landmarks',
  'group.routes': 'Routes',
  'group.saved': 'Saved',

  // --- Route options ------------------------------------------------------
  'routes.title': 'Mga ruta',
  'routes.loading': 'Naghahanap ng ruta…',
  'routes.error': 'Hindi ma-load ang mga ruta. Subukan ulit.',
  'routes.count': '{count} ruta',
  'routes.emptyStatus': 'Walang ruta',
  'routes.empty': 'Walang ruta — try a nearby landmark',
  'routes.emptyBetween': 'Walang ruta sa pagitan ng {from} at {to}',
  'routes.emptyHint': 'Subukan ang ibang starting point o magdagdag ng hintuan sa search.',
  'routes.changeStart': 'Palitan ang starting point',
  'routes.unknownPlace': 'hindi kilalang lugar',
  'routes.sortLabel': 'Ayusin ang mga ruta',
  'routes.filterRecommended': 'Recommended',
  'routes.filterCheapest': 'Cheapest',
  'routes.filterFewestTransfers': 'Fewest transfers',
  'routes.filterLessWalking': 'Less walking',
  'routes.filterLabel': 'Mga filter',
  'routes.badgeBest': 'BEST',
  'routes.badgeCheapest': 'CHEAPEST',
  'routes.badgeFewestTransfers': 'FEWEST TRANSFERS',
  'routes.badgeLeastWalking': 'LEAST WALKING',
  'routes.detail': 'Detalye',
  'routes.detailLabel': 'Detalye ng rutang {minutes} min',
  'routes.arrive': 'Dating {time}',
  'routes.direct': 'direct',
  'routes.transfers': '{count} sakay',
  'routes.walk': '{distance} lakad',
  'routes.fareLine': 'Fares: {matrix} effective {date}',
  'routes.fareMatrixLtfrb': 'LTFRB matrix',
  'routes.fareMatrixRail': 'rail fare matrix',
  'routes.fareMixed': 'mixed fare sources',
  'routes.fareNone': 'no fare',
  'routes.fareMatrixGeneric': 'fare matrix',
  'routes.modeGroup': 'Mga mode ng sakay',
  'routes.unknownMode': 'sakay ({mode})',
  'routes.sakay': 'sakay',

  // --- Mode names ---------------------------------------------------------
  'mode.walk': 'Lakad',
  'mode.jeepney': 'Jeepney',
  'mode.bus': 'Bus',
  'mode.mrt3': 'MRT-3',
  'mode.lrt1': 'LRT-1',
  'mode.lrt2': 'LRT-2',
  'mode.ferry': 'Ferry',
  'mode.uv-express': 'UV Express',
  'mode.p2p': 'P2P',
  'mode.tricycle': 'Traysikel',

  // --- Walk fallback (no transit route could be routed) -------------------
  'walkFallback.badge': 'PAGTATANTIYA NG LAKAD',
  'walkFallback.stat': 'Lakad {distance} · {minutes} min',
  'walkFallback.body':
    'Walang kilalang ruta ng sakay para sa biyaheng ito. Tantiyang paglalakad lang ito at maaaring hindi ligtas o makatotohanang lakarin.',
  'walkFallback.tooFar':
    'Mahigit {km} km ang biyaheng ito — hindi makatotohanang gawing alternatibo ang paglalakad.',
  'walkFallback.provenance': 'Tantiyang kuwenta ng BiyaHey! — hindi ito dataset.',

  // --- Trip detail --------------------------------------------------------
  'trip.title': 'Detalye ng biyahe',

  'trip.communityRoute': 'Verified na ruta ng komunidad',
  'trip.communityRouteLabel': 'Ginawa o niwasto ng komunidad at na-verify ng maintainer',
  'trip.summaryArrive': '{minutes} min · arrive {arrival}',
  'trip.start': 'Simulan ang biyahe',
  'trip.saveFailed':
    'Hindi nai-save ang biyahe — puno o naka-off ang storage ng device. Subukan ulit.',
  'trip.saveOk': 'Nai-save ang biyahe.',
  'trip.savedRoute': 'Saved route (no live data)',
  'trip.savedSnapshot': 'Saved snapshot (no live ETA)',
  'trip.lastUpdated': 'Last updated {date}',
  'trip.unsave': 'Alisin sa naka-save',
  'trip.savedNote': '{label} · last updated {date}',
  'trip.steps': 'Hakbang-hakbang',
  'trip.stepsLabel': 'Mga hakbang ng biyahe',
  'trip.landmark': 'Landmark: {hint}',
  'trip.landmarkFallback': 'walang landmark — use the stop name',
  'trip.walkTo': 'Maglakad papunta sa {place}',
  'trip.walkStat': 'Lakad {distance} · {minutes} min',
  'trip.transferBuffer': 'Allow 5 min transfer',
  'trip.informalTransfer': 'informal_transfer',
  'trip.rideTo': 'Sakay {route} papuntang {headsign}',
  'trip.lookFor': 'Look for: {route}',
  'trip.rideStat': '{start} – {end} · {minutes} min · {distance}',
  'trip.stopCounter': '{count} hintuan · baba sa {place}',
  'trip.showStops': 'show {count} {word}',
  'trip.hideStops': 'hide {count} {word}',
  'trip.stopWord': 'stop',
  'trip.stopsWord': 'stops',
  'trip.legLabel': '{mode} · leg {index} of {total}',
  'trip.stopsLabel': 'Mga hintuan',
  'trip.board': 'Sakayan',
  'trip.baba': 'Baba',
  'trip.passThrough': 'Daanan',
  'trip.lipat': 'Lipat',
  'trip.bayad': 'Bayad',

  // --- Trip live placeholder ---------------------------------------------
  'trip.liveTitle': 'Biyahe ngayon',
  'trip.liveBanner': 'no live data — expected wait',
  'trip.liveBody':
    'Walang real-time na datos para sa rutang ito. Asahan ang paghihintay sa sakayan at sundan ang static na timeline sa detalye ng biyahe.',
  'trip.cachedPlan': 'naka-cache na plano',
  'trip.noCached': 'Wala nang ruta sa cache. Bumalik sa search at mag-plano ulit.',

  // --- Fare breakdown -----------------------------------------------------
  'fare.empty': 'Walang bayad sa rutang ito.',
  'fare.notPublished': 'Walang publikadong pamasahe',
  'fare.partial': 'Bahagyang pamasahe',
  'fare.partialTotal': 'Bahagyang pamasahe ₱{amount}',
  'fare.incomplete':
    'May mga leg na walang publikadong pamasahe — hindi kasama sa total ang mga ito.',
  'fare.breakdownLabel': 'Fare breakdown',
  'fare.total': 'Total ₱{amount}',
  'fare.effective': 'Effective {date}',
  'fare.source': 'Source:',

  // --- Saved / recent -----------------------------------------------------
  'saved.title': 'Mga naka-save at kamakailan',
  'saved.offlineBadge': 'Offline — saved routes only',
  'saved.tabsLabel': 'Saved at recent na biyahe',
  'saved.tabSaved': 'Saved',
  'saved.tabRecent': 'Recent',
  'saved.listLabel': 'Mga naka-save na biyahe',
  'saved.empty': 'Wala ka pang naka-save na biyahe.',
  'saved.searchCta': 'Maghanap ng ruta',
  'saved.recentNote':
    'Awtomatikong nawawala ang mga kamakailang biyahe pagkatapos ng 30 araw.',
  'saved.recentListLabel': 'Mga kamakailang biyahe',
  'saved.recentEmpty': 'Wala pang kamakailang biyahe.',
  'saved.rename': 'Palitan',
  'saved.renameLabel': 'Palitan ang pangalan ng {name}',
  'saved.deleteLabel': 'I-delete ang {name}',
  'saved.deleteReveal': 'I-delete',
  'saved.fareLine': '₱{amount} · fare effective {date}',
  'saved.farePartial': 'Bahagyang pamasahe: ₱{amount}',
  'saved.fareNotPublished': 'Walang publikadong pamasahe',
  'saved.changed': 'Fare may have changed since you saved this.',
  'saved.expired': 'Mahigit 30 araw na ang snapshot na ito.',
  'saved.unknownPuv': 'Hindi ma-check ang fare matrix ngayon.',
  'saved.unknownNonPuv':
    'Hindi PUV fare ang snapshot na ito, kaya hindi maihahambing sa PUV matrix.',
  'saved.currentMatrix': 'Kasalukuyang fare matrix: {date}.',
  'saved.sameMatrix': 'Pareho ang fare matrix ({date}) sa snapshot.',
  'saved.deleteFailed': 'Hindi na-delete ang biyahe. Subukan ulit.',
  'saved.deleted': 'Nai-delete ang {name}.',
  'saved.restoreFailed': 'Hindi naibalik ang biyahe. Subukan ulit.',
  'saved.restored': 'Naibalik ang biyahe.',
  'saved.renamed': 'Napalitan ang pangalan ng biyahe.',
  'saved.renameFailed': 'Hindi na-save ang pangalan.',
  'saved.renameFailedDetail': 'Hindi na-save ang pangalan. Subukan ulit.',
  'saved.renameHeading': 'Pangalan ng biyahe',
  'saved.renameSave': 'I-save ang pangalan',
  'saved.deletedToast': 'Nai-delete ang biyahe.',

  // --- UX v2: Home -------------------------------------------------------
  'home.tagline': 'Ang plano mo sa bawat biyahe.',
  'home.brandSub': 'Commute planner ng Metro Manila',
  'home.recentsHeading': 'Mga kamakailang biyahe',
  'home.recentsEmpty': 'Wala pang biyahe — simulan ang unang plano mo.',
  'home.recentsLabel': 'Mga kamakailang biyahe',
  'home.planCta': 'Mag-plano ng biyahe',

  // --- UX v2: Route options ---------------------------------------------
  'routes.tripSub': '{from} → {to} · alis {time}',
  'routes.countSummary': '{count} ruta · pinakamabilis {minutes} min',
  'routes.depart': 'alis {time}',
  'routes.legStripLabel': 'Mga bahagi ng biyahe',
  'routes.legMinutes': '{minutes} min',
  'routes.legRideLabel': '{route} · {count} hintuan',
  'routes.detailAction': 'Tingnan ang detalye',
  'routes.detailActionLabel': 'Tingnan ang detalye ng rutang {minutes} min',
  'routes.selectedAnnounce': 'Napili ang rutang {minutes} min',
  'routes.mapLabel': 'Mapa ng mga ruta',
  'routes.ribbonLabel': 'Buod ng mga hakbang',

  // --- UX v2: Trip detail -----------------------------------------------
  'trip.mapLabel': 'Mapa ng ruta',
  'trip.fareHeading': 'Bayad sa biyahe',
  'trip.heroArrive': 'dating {arrival}',
  'trip.legStripLabel': 'Pindutin ang hakbang para i-focus sa mapa',
  'trip.legFocusAnnounce': 'Hakbang {index}: {title}',
  'trip.focusWhole': 'Ipakita ang buong ruta',
  'trip.wholeRoute': 'Buong ruta',
  'trip.signageLabel': 'Hanapin',
  'trip.alightAt': 'Baba sa {place}',
  'trip.stopsShow': 'Ipakita ang {count} hintuan',
  'trip.stopsHide': 'Itago ang {count} hintuan',
  'trip.stopCount': '{count} hintuan',
  'trip.legNumber': 'Hakbang {index}',
  'trip.mapHint': 'Pindutin ang isang hakbang para makita ang ruta nito.',
  // PH-wide coverage: a mapped terminal near a walk is a hint, not a leg.
  'trip.tricycleHint': 'Traysikel malamang dito — wala sa dataset',
  'trip.tricycleHintNear': 'Malapit sa {terminal} · {distance} m',

  // --- UX v2: Live walkthrough ------------------------------------------
  'trip.liveProgress': 'Hakbang {index} ng {total}',
  'trip.liveHonesty': 'Gabay lamang ito batay sa nakaplanong itinerary — walang live tracking.',
  'trip.liveCurrent': 'Kasalukuyang hakbang',
  'trip.livePrev': 'Nakaraan',
  'trip.liveNext': 'Susunod',
  'trip.liveFinish': 'Tapos ang biyahe',
  'trip.liveFinishBody': 'Narating mo na ang destinasyon. Ingat sa pag-uwi!',
  'trip.liveStartOver': 'Ulitin mula sa simula',
  'trip.liveAnnounce': 'Hakbang {index} ng {total}: {title}',
  'trip.liveMapLabel': 'Mapa ng biyahe',
  'trip.liveExit': 'Bumalik sa detalye',

  // --- UX v2: Saved ------------------------------------------------------
  'saved.titleLabel': '{from} → {to}',
  'saved.savedOn': 'Na-save noong {date}',
  'saved.recentOn': 'Huling binuksan {date}',
  'saved.legStripLabel': 'Mga bahagi ng biyahe',

  // --- UX v2: Map --------------------------------------------------------
  'map.routeCount': '{count} ruta sa mapa',
  'map.routeLegendSelected': 'Piniling ruta',
  'map.routeLegendOther': 'Ibang ruta',

  // --- About data (provenance) -------------------------------------------
  'about.title': 'Pinagmulan ng datos',
  'about.subtitle': 'Saan galing ang bawat datos, at ano ang lisensya nito.',
  'about.loading': 'Nilo-load ang mga pinagmulan ng datos…',
  'about.error': 'Hindi ma-load ang mga pinagmulan ng datos. Subukan ulit.',
  'about.errorNetwork': 'Walang koneksyon. Hindi ma-load ang mga pinagmulan ng datos.',
  'about.count': '{count} na dataset',
  'about.datasetsLabel': 'Mga dataset',
  'about.publisher': 'Tagapaglathala',
  'about.licence': 'Lisensya',
  'about.lastChecked': 'Huling tsek',
  'about.coverage': 'Saklaw',
  'about.confidence': 'Kumpiyansa',
  'about.confidenceUnpublished': 'hindi naka-publish',
  'about.openDetail': 'Buksan ang detalye',
  'about.sheetKicker': 'Lisensya at pinagmulan',
  'about.licenceHeading': 'Lisensya',
  'about.spdx': 'SPDX: {id}',
  // Derived row (`kind: 'derived'`, e.g. `walk-estimate`): BiyaHey! computes the
  // value itself, so there is no dataset licence to link to. Plain text only.
  'about.derivedLicence': 'Tantiyang kalkulado — walang lisensya ng dataset',
  'about.methodHeading': 'Paraan ng pagkalkula',
  'about.sourceHeading': 'Source',
  'about.sourceMeta': '{coverage} · huling tsek {date}',

  'about.communityHeading': 'Routes from the community',
  'about.communityBody':
    'Verified rider submissions and corrections are part of the route catalogue. Each one has evidence and a verification record before it joins the feed.',
  'about.communityCta': 'Share or correct a route',
  'about.attributionHeading': 'Attribution',
  'about.reportHeading': 'I-report ang isyu',
  'about.reportLink': 'Mag-report ng isyu sa dataset na ito',
  'about.reportUnconfigured':
    'Wala pang naka-configure na report link. Hindi pa live ang pag-report (phase 4) — huwag mag-imbento ng isyu.',

  // --- Provenance chip ----------------------------------------------------
  'provenance.missingSource': 'source unavailable',
  'provenance.dataSources': 'Data sources',

  // --- Map ----------------------------------------------------------------
  'map.region': 'Mapa ng ruta',
  'map.placeholder': 'Mapa',
  'map.locate': 'Hanapin ang lokasyon ko',
  'map.locating': 'Hinahanap ang lokasyon mo…',
  'map.located': 'Nakita ang lokasyon mo.',
  'map.denied': 'Hindi ma-access ang lokasyon. Pindutin ang mapa para maglagay ng pin.',
  'map.unavailable':
    'Hindi available ang lokasyon sa device na ito. Pindutin ang mapa para maglagay ng pin.',
  'map.timeout':
    'Matagal bago natagpuan ang lokasyon. Pindutin ang mapa para maglagay ng pin.',
  'map.pinned': 'Nakalagay na ang pin. Pindutin muli ang lokasyon para subukan ulit.',
  'map.creditKicker': 'Mga pinagmulan ng data',
  'map.creditEmpty': 'OpenFreeMap tiles, © OpenMapTiles · Data from OpenStreetMap.',

  // --- Bottom sheet -------------------------------------------------------
  'sheet.expand': 'Expand sheet',
  'sheet.collapse': 'Collapse sheet',
  'sheet.tripDetails': 'Detalye ng biyahe',

  // --- /plan route notices ------------------------------------------------
  'plan.sheetLabel': 'Mga ruta',
  'plan.originCurrent': 'Kasalukuyang lokasyon',
  'plan.locatingTitle': 'Naghahanap ng starting point',
  'plan.locatingStatus': 'Hinahanap ang lokasyon mo…',
  'plan.backToSearch': 'Bumalik sa search',
  'plan.originDeniedTitle': 'Hindi pinayagan ang lokasyon',
  'plan.originDeniedMessage':
    'Kailangan ng starting point para makapag-plano ng ruta. Payagan ang location sa browser, o pumili ng destinasyon mula sa search.',
  'plan.originTimeoutTitle': 'Matagal bago natagpuan ang lokasyon',
  'plan.originTimeoutMessage':
    'Kailangan ng starting point para makapag-plano ng ruta. Subukan ulit, o pumili ng destinasyon mula sa search.',
  'plan.originUnavailableTitle': 'Hindi available ang lokasyon',
  'plan.originUnavailableMessage':
    'Hindi available ang lokasyon sa device na ito. Kailangan ng starting point para makapag-plano — pumili ng destinasyon mula sa search.',
  'plan.originUnsupportedTitle': 'Walang location sa device na ito',
  'plan.originUnsupportedMessage':
    'Hindi sinusuportahan ng browser ang location. Kailangan ng starting point para makapag-plano — pumili ng destinasyon mula sa search.',
  'plan.missingOriginTitle': 'Pumili ng starting point',
  'plan.missingOriginMessage':
    'Kailangan ng starting point para ma-plano ang rutang ito. Pumili sa search.',
  'plan.missingDestTitle': 'Walang destinasyon',
  'plan.missingDestMessage':
    'Walang valid na destinasyon sa link. Pumili muna ng lugar sa search.',
  'plan.findPlace': 'Maghanap ng lugar',
  'plan.badOriginTitle': 'Hindi valid ang starting point',
  'plan.badOriginMessage':
    'Hindi mabasa ang starting point sa link. Bumalik sa search at pumili ulit.',
  'plan.noRouteTitle': 'Wala nang ruta',
  'plan.noIdMessage': 'Walang itinerary id sa link. Bumalik sa search at mag-plano ulit.',
  'plan.expiredMessage':
    'Hindi na available ang plan na ito sa device. Bumalik sa search at mag-plano ulit.',
} as const;

/** Every copy key, derived from the Taglish dictionary so `EN` cannot drift. */
type StringKey = keyof typeof TL;

/**
 * English fallback. Typed as `Record<StringKey, string>` so a missing or
 * misspelled key fails `tsc`, not a runtime lookup.
 */
const EN: Record<StringKey, string> = {
  // --- Shell / app chrome ------------------------------------------------
  'app.skipToContent': 'Skip to main content',
  'app.tagline': 'A community-run commute map for the Philippines',
  'app.communityPortal': 'An open-source commute planner for the Philippines',
  'app.partOf': 'An open-source project',
  'app.install': 'Install',
  'app.installHint': 'Install to your home screen',
  'app.installed': 'Installed',
  'app.updateReady': 'A new version is ready — refresh to use it.',
  'app.offlineReady': 'BiyaHey! is ready to work offline.',
  'app.github': 'GitHub',
  'nav.home': 'Home',
  'nav.plan': 'Plan',
  'nav.saved': 'Saved',
  'nav.data': 'Data',
  'nav.about': 'About',
  'nav.menu': 'Menu',
  'lang.switch': 'Switch language',
  'lang.tl': 'Taglish',
  'lang.en': 'English',
  'panel.label': 'Screen panel',
  'panel.handle': 'Panel handle',
  'panel.expand': 'Expand panel',
  'panel.collapse': 'Collapse panel',
  'panel.full': 'Full panel',
  'footer.data':
    'OpenStreetMap (ODbL 1.0) · LTFRB fare matrix · LRTA / LRMC / MRT-3 fares',
  'footer.licence': 'MIT · ODbL 1.0 · CC BY 4.0',
  'footer.linkData': 'Data sources',
  'footer.built': 'Built by the community, for the community.',

  'footer.contribute': 'Contribute a route',

  // --- Contribute (community routes) --------------------------------------
  'contribute.eyebrow': 'Community',
  'contribute.title': 'Share a route',
  'contribute.intro':
    'Missing a route, or is one wrong? Send it in — a maintainer checks the evidence before it reaches the app.',
  'contribute.docsLink': 'How routes are verified',
  'contribute.kindLegend': 'What are you submitting?',
  'contribute.kindAdd': 'A new route',
  'contribute.kindCorrection': 'A correction to an existing route',
  'contribute.kindHint':
    'For a correction, leave a field blank to keep it unchanged. At least one field must change.',
  'contribute.vehicleLegend': 'Route',
  'contribute.mode': 'Vehicle type',
  'contribute.modeJeepney': 'Jeepney',
  'contribute.modeUvExpress': 'UV Express',
  'contribute.code': 'Route code',
  'contribute.codeHint': 'LTFRB route number, e.g. T101 or C20 (A–Z, 0–9; 2–8 characters).',
  'contribute.codeCorrectionHint': 'Code of the route you are correcting, e.g. T101.',
  'contribute.name': 'Route name',
  'contribute.nameHint': 'As published: "<endpoint> - <endpoint> via <road>".',
  'contribute.nameCorrectionHint': 'Blank = unchanged.',
  'contribute.endpointsLegend': 'Route endpoints',
  'contribute.endpointFrom': 'From',
  'contribute.endpointTo': 'To',
  'contribute.viaRoads': 'Roads along the route',
  'contribute.viaRoadsHint': 'One road per line. May be blank when the evidence names none.',
  'contribute.landmarks': 'Stop landmarks',
  'contribute.landmarksHint':
    'One name per line, in travel order. At least two are required, and they must match OSM stop names.',
  'contribute.operator': 'Operator',
  'contribute.operatorHint': 'As published. Blank = not published.',
  'contribute.headwayPeak': 'Headway, peak (min)',
  'contribute.headwayOffpeak': 'Headway, off-peak (min)',
  'contribute.typicalLength': 'Route length (km)',
  'contribute.numberHint': 'Blank when the evidence states none. Never guess.',
  'contribute.evidenceLegend': 'Evidence and contributor',
  'contribute.contributor': 'Name or handle',
  'contribute.contributorHint': 'This is the only name shown in the registry; no other personal data is stored.',
  'contribute.evidenceUrl': 'Evidence (https URL)',
  'contribute.evidenceUrlHint':
    'A link to an announcement, photo or operator post that backs the route.',
  'contribute.notes': 'Additional notes',
  'contribute.notesHint':
    'A fare observation can go here. It is reviewed against the published matrix and never applied straight to the app.',
  'contribute.licence': 'I dedicate this submission to the public domain under CC0 1.0.',
  'contribute.licenceHint':
    'Verified rows appear in the app and the derived feed. The app stores no personal data.',
  'contribute.submitIssue': 'Open a GitHub issue',
  'contribute.copyYaml': 'Copy the YAML',
  'contribute.copied': 'Copied.',
  'contribute.downloadYaml': 'Download the YAML',
  'contribute.downloaded': 'YAML downloaded.',
  'contribute.preview': 'Submission preview',
  'contribute.previewHint': 'This is exactly what would be added to the registry as a pending row.',
  'contribute.previewUnavailable': 'Complete the fields to see the preview.',
  'contribute.errorsSummary': '{count} field(s) need attention.',
  'contribute.error.required': 'This is required.',
  'contribute.error.format': 'Wrong format.',
  'contribute.error.range': 'Must be a positive number.',
  'contribute.error.licence': 'The CC0 consent is required.',
  'contribute.error.unchanged': 'Pick at least one field to change.',
  'contribute.issueOpened': 'GitHub issue opened. Review and submit it there.',
  'contribute.copyFailed': "Couldn't copy. You can download the YAML instead.",
  'contribute.buildFailed': "Couldn't build the YAML. Check the fields.",
  'contribute.privacyNote':
    'The app stores nothing server-side. Your submission goes through a GitHub issue and maintainer review; a GitHub account is required to submit there.',
  'contribute.docsHeading': 'How this works',
  'contribute.docsBody':
    'Every submission starts pending. A maintainer checks the evidence, and a verified row enters the data build and reaches the app after a feed rebuild. Unverified rows never reach the map.',

  // --- Contribute: add-route wizard ---------------------------------------
  'contribute.stepperLabel': 'Steps',
  'contribute.stepSketch': 'Stops',
  'contribute.stepDetails': 'Details',
  'contribute.stepSend': 'Evidence',
  'contribute.next': 'Next',
  'contribute.sketchTitle': 'Where does the route start and end?',
  'contribute.sketchIntro':
    'Add the stops in travel order. The first stop is the start and the last is the end; the sketch appears on the map as you go.',
  'contribute.sketchLegend':
    'Green pin is the start, red is the end. The dashed line is a sketch — it follows the streets where it can, but it is not the exact route.',
  'contribute.stopSearchLabel': 'Search for a stop',
  'contribute.stopSearchHint': 'Pick from the list so it appears on the map.',
  'contribute.stopSearchPlaceholder': 'e.g. Cubao',
  'contribute.stopSearchIdle': 'Type to search for a stop.',
  'contribute.stopsRequired': 'At least two stops are required — the start and the end.',
  'contribute.stopFallbackToggle': 'Type the stop name instead',
  'contribute.stopFallbackHint':
    'If the search cannot find the terminal, enter its exact name. It will not appear on the map but is still submitted.',
  'contribute.stopFallbackLabel': 'Stop name',
  'contribute.stopFallbackAdd': 'Add the name',
  'contribute.stopListLabel': 'Stops in travel order',
  'contribute.stopsEmpty': 'No stops yet. Search above to add the start.',
  'contribute.stopStart': 'Start',
  'contribute.stopEnd': 'End',
  'contribute.stopNumber': 'Stop {index}',
  'contribute.stopMoveUp': 'Move {name} earlier',
  'contribute.stopMoveDown': 'Move {name} later',
  'contribute.stopRemove': 'Remove {name}',
  'contribute.stopUnplaced': 'Not on the map — make sure the name is exact.',
  'contribute.stopAdded': 'Added: {name} — {count} stops in the list.',
  'contribute.stopDuplicate': 'That stop is already in the list.',
  'contribute.stopLimit': 'You can add up to {count} stops.',
  'contribute.detailsTitle': 'Route details',
  'contribute.detailsIntro': 'Write this as the evidence publishes it. Never guess a blank.',
  'contribute.endpointsAutofillHint':
    'Filled from the first and last stop. Change it only when the evidence says otherwise.',
  'contribute.sendTitle': 'Evidence and sending',
  'contribute.sendIntro':
    'A link that backs the route is required. A maintainer reviews it before it reaches the app.',
  'contribute.whatNextHeading': 'What happens next?',
  'contribute.whatNextBody':
    'Your submission starts pending. A maintainer checks the evidence; when verified, it enters the data build and reaches the app after a feed rebuild.',
  'desktop.mapLabel': 'Route map',
  'home.searchPill': 'Where are you going?',
  'home.planPrompt': 'Plan a trip',
  'home.planPromptBody': 'Pick a start and a destination to see your options.',
  'home.recentTitle': 'Recent trips',
  'home.offlineHint': 'BiyaHey! can be installed and used without a signal.',

  'common.back': 'Back',
  'common.retry': 'Try again',
  'common.cancel': 'Cancel',
  'common.close': 'Close',
  'common.save': 'Save',
  'common.saved': 'Saved',
  'common.delete': 'Delete',
  'common.open': 'Open',
  'common.undo': 'Undo',
  'common.fare': 'Fare',
  'common.estimate': 'Estimate',
  'common.aboutData': 'About data',
  'common.dataSources': 'Data sources',
  'common.offline': 'Offline',
  'common.loading': 'Loading…',

  'home.sheetLabel': 'Home',
  'home.eyebrow': 'Trip planning',
  'home.brand': 'BiyaHey!',
  'home.hint': 'Drag the sheet up to plan a route.',
  'home.saved': 'Saved and recent',

  'search.placeholder': 'Where are you going?',
  'search.label': 'Search for a place',
  'search.heading': 'Where to?',
  'search.clear': 'Clear search',
  'search.title': 'Plan a trip',
  'search.fromLabel': 'From',
  'search.toLabel': 'To',
  'search.fromPlaceholder': 'Where are you coming from?',
  'search.stopPlaceholder': 'Where will you stop?',
  'search.stopLabel': 'Stop {index}',
  'search.addStop': 'Add a stop',
  'search.removeStop': 'Remove stop',
  'search.removeStopIndex': 'Remove stop {index}',
  'search.swap': 'Swap from and to',
  'search.useMyLocation': 'Use my location',
  'search.findRoute': 'Find a route',
  'search.noStops': 'No stops found for “{query}”.',
  'search.partialNoStops': 'No complete stops found for “{query}”.',
  'search.locateDenied':
    'Location was not allowed. Pick a place for “From” or try again.',
  'search.locateUnavailable':
    "Location isn't available on this device. Pick a place for “From”.",
  'search.locateTimeout':
    'Finding the location took too long. Try again or pick a place for “From”.',
  'search.locateUnsupported':
    "This device has no location. Pick a place for “From”.",
  'search.results': '{count} result(s)',
  'search.loading': 'Searching…',
  'search.offline': 'No signal — showing saved places',
  'search.error': "Couldn't load search. Try again.",
  'search.idle': 'Type to search stops, landmarks and routes.',
  'search.noResults': 'No results for “{query}”.',
  'search.partialNoResults': 'No complete results for “{query}”.',
  'search.partialNote': 'Results may be incomplete.',
  'search.recentsHeading': 'Recent searches',
  'search.savedPlaces': 'Saved places',
  'search.noSavedPlaces': 'No saved places yet. Tap “Saved places” to store one.',
  'group.stops': 'Stops',
  'group.landmarks': 'Landmarks',
  'group.routes': 'Routes',
  'group.saved': 'Saved',

  'routes.title': 'Routes',
  'routes.loading': 'Finding routes…',
  'routes.error': "Couldn't load routes. Try again.",
  'routes.count': '{count} routes',
  'routes.emptyStatus': 'No routes',
  'routes.empty': 'No route — try a nearby landmark',
  'routes.emptyBetween': 'No route between {from} and {to}',
  'routes.emptyHint': 'Try a different starting point or add a stop in search.',
  'routes.changeStart': 'Change the starting point',
  'routes.unknownPlace': 'unknown place',
  'routes.sortLabel': 'Sort routes',
  'routes.filterRecommended': 'Recommended',
  'routes.filterCheapest': 'Cheapest',
  'routes.filterFewestTransfers': 'Fewest transfers',
  'routes.filterLessWalking': 'Less walking',
  'routes.filterLabel': 'Filters',
  'routes.badgeBest': 'BEST',
  'routes.badgeCheapest': 'CHEAPEST',
  'routes.badgeFewestTransfers': 'FEWEST TRANSFERS',
  'routes.badgeLeastWalking': 'LEAST WALKING',
  'routes.detail': 'Details',
  'routes.detailLabel': 'Details for the {minutes}-minute route',
  'routes.arrive': 'Arrive {time}',
  'routes.direct': 'direct',
  'routes.transfers': '{count} rides',
  'routes.walk': '{distance} walk',
  'routes.fareLine': 'Fares: {matrix} effective {date}',
  'routes.fareMatrixLtfrb': 'LTFRB matrix',
  'routes.fareMatrixRail': 'rail fare matrix',
  'routes.fareMixed': 'mixed fare sources',
  'routes.fareNone': 'no fare',
  'routes.fareMatrixGeneric': 'fare matrix',
  'routes.modeGroup': 'Travel modes',
  'routes.unknownMode': 'ride ({mode})',
  'routes.sakay': 'ride',

  'mode.walk': 'Walk',
  'mode.jeepney': 'Jeepney',
  'mode.bus': 'Bus',
  'mode.mrt3': 'MRT-3',
  'mode.lrt1': 'LRT-1',
  'mode.lrt2': 'LRT-2',
  'mode.ferry': 'Ferry',
  'mode.uv-express': 'UV Express',
  'mode.p2p': 'P2P',
  'mode.tricycle': 'Tricycle',

  'walkFallback.badge': 'WALK ESTIMATE',
  'walkFallback.stat': 'Walk {distance} · {minutes} min',
  'walkFallback.body':
    'No transit route is known for this trip. This is a walking estimate and may not be a safe or realistic walk.',
  'walkFallback.tooFar':
    'This trip is over {km} km — walking is not a realistic alternative for that distance.',
  'walkFallback.provenance': 'A BiyaHey!-computed estimate — not a dataset.',

  'trip.title': 'Trip details',

  'trip.communityRoute': 'Verified community route',
  'trip.communityRouteLabel': 'Added or corrected by the community and verified by a maintainer',
  'trip.summaryArrive': '{minutes} min · arrive {arrival}',
  'trip.start': 'Start trip',
  'trip.saveFailed': "Couldn't save the trip — device storage is full or off. Try again.",
  'trip.saveOk': 'Trip saved.',
  'trip.savedRoute': 'Saved route (no live data)',
  'trip.savedSnapshot': 'Saved snapshot (no live ETA)',
  'trip.lastUpdated': 'Last updated {date}',
  'trip.unsave': 'Remove from saved',
  'trip.savedNote': '{label} · last updated {date}',
  'trip.steps': 'Step by step',
  'trip.stepsLabel': 'Trip steps',
  'trip.landmark': 'Landmark: {hint}',
  'trip.landmarkFallback': 'no landmark — use the stop name',
  'trip.walkTo': 'Walk to {place}',
  'trip.walkStat': 'Walk {distance} · {minutes} min',
  'trip.transferBuffer': 'Allow 5 min transfer',
  'trip.informalTransfer': 'informal_transfer',
  'trip.rideTo': 'Ride {route} to {headsign}',
  'trip.lookFor': 'Look for: {route}',
  'trip.rideStat': '{start} – {end} · {minutes} min · {distance}',
  'trip.stopCounter': '{count} stops · alight at {place}',
  'trip.showStops': 'show {count} {word}',
  'trip.hideStops': 'hide {count} {word}',
  'trip.stopWord': 'stop',
  'trip.stopsWord': 'stops',
  'trip.legLabel': '{mode} · leg {index} of {total}',
  'trip.stopsLabel': 'Stops',
  'trip.board': 'Board',
  'trip.baba': 'Alight',
  'trip.passThrough': 'Pass through',
  'trip.lipat': 'Transfer',
  'trip.bayad': 'Fare',

  'trip.liveTitle': 'Trip status',
  'trip.liveBanner': 'no live data — expected wait',
  'trip.liveBody':
    'No real-time data for this route. Expect a wait at the stop and follow the static timeline in the trip details.',
  'trip.cachedPlan': 'cached plan',
  'trip.noCached': 'No route left in the cache. Go back to search and plan again.',

  'fare.empty': 'No fare on this route.',
  'fare.notPublished': 'Fare not published',
  'fare.partial': 'Partial fare',
  'fare.partialTotal': 'Partial fare ₱{amount}',
  'fare.incomplete': 'Some legs have no published fare — the total excludes them.',
  'fare.breakdownLabel': 'Fare breakdown',
  'fare.total': 'Total ₱{amount}',
  'fare.effective': 'Effective {date}',
  'fare.source': 'Source:',

  'saved.title': 'Saved and recent',
  'saved.offlineBadge': 'Offline — saved routes only',
  'saved.tabsLabel': 'Saved and recent trips',
  'saved.tabSaved': 'Saved',
  'saved.tabRecent': 'Recent',
  'saved.listLabel': 'Saved trips',
  'saved.empty': 'You have no saved trips yet.',
  'saved.searchCta': 'Find a route',
  'saved.recentNote': 'Recent trips expire automatically after 30 days.',
  'saved.recentListLabel': 'Recent trips',
  'saved.recentEmpty': 'No recent trips yet.',
  'saved.rename': 'Rename',
  'saved.renameLabel': 'Rename {name}',
  'saved.deleteLabel': 'Delete {name}',
  'saved.deleteReveal': 'Delete',
  'saved.fareLine': '₱{amount} · fare effective {date}',
  'saved.farePartial': 'Partial fare: ₱{amount}',
  'saved.fareNotPublished': 'Fare not published',
  'saved.changed': 'Fare may have changed since you saved this.',
  'saved.expired': 'This snapshot is over 30 days old.',
  'saved.unknownPuv': "Can't check the fare matrix right now.",
  'saved.unknownNonPuv':
    "This snapshot isn't a PUV fare, so it can't be compared with the PUV matrix.",
  'saved.currentMatrix': 'Current fare matrix: {date}.',
  'saved.sameMatrix': 'Same fare matrix ({date}) as the snapshot.',
  'saved.deleteFailed': "Couldn't delete the trip. Try again.",
  'saved.deleted': 'Deleted {name}.',
  'saved.restoreFailed': "Couldn't restore the trip. Try again.",
  'saved.restored': 'Trip restored.',
  'saved.renamed': 'Trip renamed.',
  'saved.renameFailed': "Couldn't save the name.",
  'saved.renameFailedDetail': "Couldn't save the name. Try again.",
  'saved.renameHeading': 'Trip name',
  'saved.renameSave': 'Save name',
  'saved.deletedToast': 'Trip deleted.',

  'home.tagline': 'Your plan for every commute.',
  'home.brandSub': 'Metro Manila commute planner',
  'home.recentsHeading': 'Recent trips',
  'home.recentsEmpty': 'No trips yet — plan your first one.',
  'home.recentsLabel': 'Recent trips',
  'home.planCta': 'Plan a trip',

  'routes.tripSub': '{from} → {to} · departs {time}',
  'routes.countSummary': '{count} routes · fastest {minutes} min',
  'routes.depart': 'departs {time}',
  'routes.legStripLabel': 'Trip legs',
  'routes.legMinutes': '{minutes} min',
  'routes.legRideLabel': '{route} · {count} stops',
  'routes.detailAction': 'View details',
  'routes.detailActionLabel': 'View details for the {minutes}-minute route',
  'routes.selectedAnnounce': 'Selected the {minutes}-minute route',
  'routes.mapLabel': 'Routes map',
  'routes.ribbonLabel': 'Step summary',

  'trip.mapLabel': 'Route map',
  'trip.fareHeading': 'Trip fare',
  'trip.heroArrive': 'arrive {arrival}',
  'trip.legStripLabel': 'Press a step to focus it on the map',
  'trip.legFocusAnnounce': 'Step {index}: {title}',
  'trip.focusWhole': 'Show the whole route',
  'trip.wholeRoute': 'Whole route',
  'trip.signageLabel': 'Look for',
  'trip.alightAt': 'Alight at {place}',
  'trip.stopsShow': 'Show {count} stops',
  'trip.stopsHide': 'Hide {count} stops',
  'trip.stopCount': '{count} stops',
  'trip.legNumber': 'Step {index}',
  'trip.mapHint': 'Press a step to see its route.',
  // PH-wide coverage: a mapped terminal near a walk is a hint, not a leg.
  'trip.tricycleHint': 'Tricycle likely here — not in the dataset',
  'trip.tricycleHintNear': 'Near {terminal} · {distance} m',

  'trip.liveProgress': 'Step {index} of {total}',
  'trip.liveHonesty': 'This is a guide based on the planned itinerary — no live tracking.',
  'trip.liveCurrent': 'Current step',
  'trip.livePrev': 'Previous',
  'trip.liveNext': 'Next',
  'trip.liveFinish': 'Trip complete',
  'trip.liveFinishBody': 'You have reached your destination. Take care!',
  'trip.liveStartOver': 'Start over from the beginning',
  'trip.liveAnnounce': 'Step {index} of {total}: {title}',
  'trip.liveMapLabel': 'Trip map',
  'trip.liveExit': 'Back to details',

  'saved.titleLabel': '{from} → {to}',
  'saved.savedOn': 'Saved on {date}',
  'saved.recentOn': 'Last opened {date}',
  'saved.legStripLabel': 'Trip legs',

  'map.routeCount': '{count} routes on the map',
  'map.routeLegendSelected': 'Selected route',
  'map.routeLegendOther': 'Other route',

  'about.title': 'Data sources',
  'about.subtitle': 'Where each dataset comes from and what its licence is.',
  'about.loading': 'Loading data sources…',
  'about.error': "Couldn't load data sources. Try again.",
  'about.errorNetwork': "No connection. Couldn't load data sources.",
  'about.count': '{count} datasets',
  'about.datasetsLabel': 'Datasets',
  'about.publisher': 'Publisher',
  'about.licence': 'Licence',
  'about.lastChecked': 'Last checked',
  'about.coverage': 'Coverage',
  'about.confidence': 'Confidence',
  'about.confidenceUnpublished': 'not published',
  'about.openDetail': 'Open details',
  'about.sheetKicker': 'Licence and source',
  'about.licenceHeading': 'Licence',
  'about.spdx': 'SPDX: {id}',
  'about.derivedLicence': 'Computed estimate — no dataset licence',
  'about.methodHeading': 'How it is computed',
  'about.sourceHeading': 'Source',
  'about.sourceMeta': '{coverage} · last checked {date}',

  'about.communityHeading': 'Routes from the community',
  'about.communityBody':
    'Verified rider submissions and corrections are part of the route catalogue. Each one has evidence and a verification record before it joins the feed.',
  'about.communityCta': 'Share or correct a route',
  'about.attributionHeading': 'Attribution',
  'about.reportHeading': 'Report an issue',
  'about.reportLink': 'Report an issue with this dataset',
  'about.reportUnconfigured':
    "No report link configured yet. Reporting isn't live (phase 4) — don't invent an issue.",

  'provenance.missingSource': 'source unavailable',
  'provenance.dataSources': 'Data sources',

  'map.region': 'Route map',
  'map.placeholder': 'Map',
  'map.locate': 'Find my location',
  'map.locating': 'Finding your location…',
  'map.located': 'Found your location.',
  'map.denied': "Can't access location. Tap the map to drop a pin.",
  'map.unavailable': "Location isn't available on this device. Tap the map to drop a pin.",
  'map.timeout': 'Finding the location took too long. Tap the map to drop a pin.',
  'map.pinned': 'Pin placed. Tap the location button to try again.',
  'map.creditKicker': 'Data sources',
  'map.creditEmpty': 'OpenFreeMap tiles, © OpenMapTiles · Data from OpenStreetMap.',

  'sheet.expand': 'Expand sheet',
  'sheet.collapse': 'Collapse sheet',
  'sheet.tripDetails': 'Trip details',

  'plan.sheetLabel': 'Routes',
  'plan.originCurrent': 'Current location',
  'plan.locatingTitle': 'Finding a starting point',
  'plan.locatingStatus': 'Finding your location…',
  'plan.backToSearch': 'Back to search',
  'plan.originDeniedTitle': 'Location not allowed',
  'plan.originDeniedMessage':
    'A starting point is needed to plan a route. Allow location in the browser, or pick a destination from search.',
  'plan.originTimeoutTitle': 'Finding the location took too long',
  'plan.originTimeoutMessage':
    'A starting point is needed to plan a route. Try again, or pick a destination from search.',
  'plan.originUnavailableTitle': 'Location unavailable',
  'plan.originUnavailableMessage':
    'Location is not available on this device. A starting point is needed to plan — pick a destination from search.',
  'plan.originUnsupportedTitle': 'No location on this device',
  'plan.originUnsupportedMessage':
    'This browser does not support location. A starting point is needed to plan — pick a destination from search.',
  'plan.missingOriginTitle': 'Pick a starting point',
  'plan.missingOriginMessage':
    'A starting point is needed to plan this route. Pick one in search.',
  'plan.missingDestTitle': 'No destination',
  'plan.missingDestMessage':
    'The link has no valid destination. Pick a place in search first.',
  'plan.findPlace': 'Find a place',
  'plan.badOriginTitle': 'Invalid starting point',
  'plan.badOriginMessage':
    "The link's starting point cannot be read. Go back to search and pick again.",
  'plan.noRouteTitle': 'No route available',
  'plan.noIdMessage': 'The link has no itinerary id. Go back to search and plan again.',
  'plan.expiredMessage':
    'This plan is no longer available on the device. Go back to search and plan again.',
};

/**
 * Every locale's strings. `tl` is the default and `en` is complete; both expose
 * the same key set, which is what `StringKey` guarantees at compile time.
 */
export const STRINGS: Record<Locale, Record<string, string>> = { tl: TL, en: EN };

/** Default UI locale: the Taglish voice. */
export const DEFAULT_LOCALE: Locale = 'tl';

/** Narrow an untrusted value (e.g. a stored setting) to a supported locale. */
export function isLocale(value: unknown): value is Locale {
  return value === 'tl' || value === 'en';
}

function fill(template: string, vars?: StringVars): string {
  if (vars === undefined) {
    return template;
  }
  return template.replace(/\{(\w+)\}/g, (placeholder, name: string) => {
    const value = vars[name];
    return value === undefined ? placeholder : String(value);
  });
}

/**
 * Look `key` up in `locale`, falling back to `tl` and finally to the key
 * itself, so a missing string never breaks a render.
 */
export function translate(locale: Locale, key: string, vars?: StringVars): string {
  const template = STRINGS[locale][key] ?? STRINGS[DEFAULT_LOCALE][key] ?? key;
  return fill(template, vars);
}

/** Translate bound to the default locale, for pure helpers and module constants. */
export const defaultT: Translate = (key, vars) => translate(DEFAULT_LOCALE, key, vars);
