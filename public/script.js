import { initializeApp, getApps } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getDatabase, ref, onValue, get, update, connectDatabaseEmulator } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js';
import { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithCustomToken, signInWithPopup, signOut, connectAuthEmulator } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { CATALOG_TRANSLATIONS } from './catalog-translations.js';
import { normalizeNumericString, parseOptionalPrice, priceInputIsInvalid, validateOptionalPriceRange, safeFloatingAdd, safeFloatingMultiply, normalizeMeasurement } from './catalog-price-filters.mjs';

const IS_LOCAL_EMULATOR = (location.hostname === 'localhost' || location.hostname === '127.0.0.1') && (new URLSearchParams(location.search).get('emulator') === '1' || window.__FORCE_EMULATOR__ === true);
const firebaseConfig = IS_LOCAL_EMULATOR ? {
  apiKey: 'demo-api-key', authDomain: 'demo-spider-staging.firebaseapp.com',
  databaseURL: 'http://127.0.0.1:9000?ns=demo-spider-staging', projectId: 'demo-spider-staging', storageBucket: 'demo-spider-staging.appspot.com'
} : {
  apiKey: 'AIzaSyA3_h6cWLhOx3nBgH2mGBAUpVaGpqQOxz0',
  authDomain: 'spider-aaa19.firebaseapp.com',
  databaseURL: 'https://spider-aaa19-default-rtdb.asia-southeast1.firebasedatabase.app',
  projectId: 'spider-aaa19', storageBucket: 'spider-aaa19.firebasestorage.app'
};
const app = initializeApp(firebaseConfig);
const db = getDatabase(app);
const auth = getAuth(app);
if (IS_LOCAL_EMULATOR) {
  connectDatabaseEmulator(db, '127.0.0.1', 9000);
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
}
const provider = new GoogleAuthProvider();

// Defensive service worker & legacy cache storage unregistration
if ('serviceWorker' in navigator) {
  try {
    navigator.serviceWorker.getRegistrations().then((registrations) => {
      for (const registration of registrations) {
        registration.unregister();
      }
    }).catch(() => {});
  } catch {}
}
if ('caches' in window) {
  try {
    caches.keys().then((names) => {
      for (const name of names) {
        caches.delete(name);
      }
    }).catch(() => {});
  } catch {}
}

const CART_STORAGE_KEY = 'spider.cart.v1';
const FAVORITES_KEY = 'spider.favorites.v1';
const ALERTS_KEY = 'spider.availability-alerts.v1';
const BACKEND_URL = IS_LOCAL_EMULATOR
  ? 'http://127.0.0.1:8787'
  : 'https://spider-backend.coffee101.workers.dev';
let pendingReceipt = null;

const state = {
  products: [],
  productsLoaded: false,
  categories: [],
  categoryLoad: 'loading',
  cart: [],
  favorites: [],
  settings: {},
  brandLogos: {},
  filters: emptyCatalogFilters(),
  catalogView: 'grid',
  showCategories: false,
  showBrands: true,
  categoryPanelId: '',
  brandSearch: '',
  showAllBrands: false,
  catalogLoad: 'loading',
  compare: ['', ''],
  comparePickerSlot: 0,
  builder: {},
  builderPriceVisible: false,
  upgrade: {}, upgradeIsNew: {},
  builderCatalog: { part: '', category: '', brand: '', search: '' },
  upgradeCatalog: { category: '', brand: '', search: '' },
  availabilityProductId: '',
  accountProfile: null,
  accountMode: 'account',
  privatePrices: {},
  accountOrders: []
};

function normalizeAccountProfile(user, profile = {}) {
  const source = profile && typeof profile === 'object' ? profile : {};
  const fullName = String(source.name || user?.displayName || '').trim();
  const firstName = String(source.firstName || fullName.split(/\s+/)[0] || '').trim();
  const lastName = String(source.lastName || (fullName.split(/\s+/).slice(1).join(' ')) || '').trim();
  return { ...source, uid: user?.uid || source.uid || '', firstName, lastName, name: String(source.name || [firstName, lastName].filter(Boolean).join(' ')).trim(), email: source.email || user?.email || '', phone: source.phone || user?.phoneNumber || '' };
}

function updateAccountGreeting() {
  const greeting = $('accountGreeting');
  if (!greeting) return;
  const firstName = String(state.accountProfile?.firstName || '').trim();
  greeting.hidden = !authUser || !firstName;
  greeting.textContent = firstName ? `${language === 'en' ? 'Hello,' : 'مرحباً،'} ${firstName}` : '';
}

async function loadAccountProfile(user) {
  if (!user) { state.accountProfile = null; state.accountOrders = []; return; }
  const profileSnapshot = await get(ref(db, `profiles/${user.uid}`));
  state.accountProfile = normalizeAccountProfile(user, profileSnapshot.exists() ? profileSnapshot.val() : {});
  state.accountOrders = [];
  try {
    const response = await fetch(`${BACKEND_URL}/api/store/orders`, { headers: { Authorization: `Bearer ${await user.getIdToken()}` } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || data.code || 'ORDERS_LOOKUP_FAILED');
    state.accountOrders = Array.isArray(data.orders) ? data.orders : [];
  } catch (error) { console.error('Account orders load skipped', { code: error?.code || 'ORDERS_READ_UNAVAILABLE' }); }
}

const LANGUAGE_STORAGE_KEY = 'spider.language.v1';
const THEME_STORAGE_KEY = 'spider.theme.v1';
const I18N = {
  ar: {
    languageButton: 'EN', themeLight: 'الوضع النهاري', themeDark: 'الوضع الليلي',
    electronicsWorld: 'عالم الإلكترونيات بين إيديك', store: 'سبايدر للإلكترونيات', electronics: 'للإلكترونيات',
    originalPerformance: 'أجهزة أصلية .. أداء أعلى .. تجربة أفضل', buildNow: 'ابنِ تجميعتك الآن',
    searchPlaceholder: 'ابحث عن منتج، شركة أو موديل ...', browseSections: 'تصفح الأقسام', allProducts: 'جميع المنتجات',
    latestProducts: 'أحدث المنتجات', productResults: 'نتائج المنتجات', showAll: 'عرض الكل', brands: 'العلامات التجارية', searchFilter: 'بحث', brandFilter: 'علامة تجارية', categoryFilter: 'قسم',
    show: 'إظهار', hide: 'إخفاء', clearFilter: 'إلغاء الفلتر', compare: 'مقارنة المنتجات', clearCompare: 'مسح المقارنة',
    category: 'القسم', brand: 'العلامة التجارية', allCategories: 'كل الأقسام', allBrands: 'كل العلامات', firstProduct: 'المنتج الأول', secondProduct: 'المنتج الثاني', chooseProduct: 'اختر منتجاً', compareNow: 'قارن الآن',
    upgrade: 'طوّر حاسبتك', chooseSpec: 'اختر مواصفة واحدة على الأقل لبدء الاقتراح.',
    footerPride: 'نعتز بثقتكم', whatsapp: 'واتساب', instagram: 'إنستغرام', map: 'الموقع الجغرافي', facebook: 'فيسبوك',
    cart: 'سلة المشتريات', emptyCart: 'السلة فارغة', total: 'المجموع الكلي', checkout: 'إتمام الطلب', clearCart: 'مسح جميع محتويات السلة', clearCartTitle: 'مسح السلة', clearCartMessage: 'هل تريد مسح جميع المنتجات من السلة؟', cancel: 'إلغاء', close: 'إغلاق',
    checkoutTitle: 'إتمام الطلب', fullName: 'الاسم الكامل', phone: 'رقم الهاتف (07XXXXXXXXX)', chooseGovernorate: 'اختر المحافظة...', city: 'المدينة / المنطقة', address: 'العنوان التفصيلي', notes: 'ملاحظات إضافية (اختياري)', confirmOrder: 'تأكيد وحفظ الطلب ثم فتح واتساب', orderNote: 'لن تُفرغ السلة إذا فشل التحقق أو حفظ الطلب.',
    details: 'التفاصيل', addToCart: 'أضف للسلة', notify: 'نبّهني عند التوفر', available: 'متوفر', limited: 'كمية محدودة', unavailable: 'غير متوفر', builderOnlyLabel: 'يباع مع التجميعة فقط', builderOnlyMessage: 'هذا المنتج يباع مع التجميعة فقط',
    account: 'حسابي والمفضلة', loginHint: 'سجّل دخولك لحفظ المفضلة على هذا الجهاز باسم حسابك.', google: 'متابعة عبر Google', phoneOtp: 'تسجيل الدخول برقم الهاتف',
    favorites: 'المفضلة', open: 'فتح', noFavorites: 'لم تضف منتجات إلى المفضلة بعد.', logout: 'خروج',
    builderTitle: 'ابنِ تجميعتك', builderIntro: 'اختر القطع المنشورة فعلياً، وشاهد الإجمالي وفحص التوافق قبل إضافة التجميعة إلى السلة.', parts: 'قطع التجميعة', savedBuild: 'اختياراتك محفوظة عند الرجوع إلى المتجر.', buildTotal: 'إجمالي التجميعة', addBuild: 'أضف التجميعة إلى السلة', quote: 'اطلب عرض سعر', backStore: 'العودة إلى المتجر',
    choosePart: 'اختر القطعة', searchPart: 'ابحث بالاسم أو الموديل', quoteTitle: 'عرض سعر للتجميعة', copyQuote: 'نسخ العرض', shareWhatsApp: 'مشاركة عبر واتساب', quoteNote: 'هذا عرض سعر قابل للتغير، وليس طلب شراء مؤكداً.',
    compatibility: 'اختر القطع لفحص التوافق.', noPublished: 'لا توجد منتجات منشورة مطابقة.', noDescription: 'لا يوجد وصف إضافي منشور.',
    chatbot: 'مساعد SPIDER', chatPlaceholder: 'اكتب سؤالك...', chatbotWelcome: 'هلا بيك بـ SPIDER! اختار سؤالاً حتى أساعدك من المنتجات المنشورة.',
    noSections: 'لا توجد أقسام منشورة حالياً.', noProducts: 'لا توجد منتجات منشورة مطابقة للبحث أو الفلتر.', noBrands: 'لا توجد علامات في المنتجات المنشورة.', noResults: 'لا توجد نتائج منشورة', tryAnother: 'جرّب اسم شركة أو موديل آخر',
    selectedParts: 'قطع', unknown: 'غير معروف', change: 'تغيير', remove: 'إزالة', clear: 'مسح', chooseProductNumber: 'اختر المنتج', comparisonSameCategory: 'اختر منتجين من نفس القسم لإظهار مقارنة عادلة.', noSpecs: 'لا توجد مواصفات منشورة للمقارنة.', notAvailable: 'غير متوفر', showBrands: 'اضغط لإظهار العلامات التجارية', hideBrands: 'اضغط لإخفاء العلامات التجارية',
    builderCatalogTitle: 'منتجات التجميعة', builderSearch: 'ابحث بالاسم أو الموديل', builderCategory: 'القسم', builderBrand: 'العلامة التجارية', chooseForBuild: 'اختيار لهذه التجميعة', selectedForBuild: 'مختارة', allParts: 'كل القطع', builderSummary: 'ملخص التجميعة', builderHint: 'أجزاؤك المختارة', productCount: 'منتجات', notificationsSaved: 'تم حفظ طلب التنبيه على جهازك. الإرسال يحتاج خدمة مفعّلة.', added: 'تمت إضافة المنتج إلى السلة', buildAdded: 'تمت إضافة القطع المنشورة إلى السلة.', sameProduct: 'لا يمكن اختيار المنتج نفسه في المقارنة مرتين.'
  },
  en: {
    languageButton: 'AR', themeLight: 'Light mode', themeDark: 'Dark mode',
    electronicsWorld: 'The world of electronics in your hands', store: 'Spider Electronics', electronics: 'Electronics',
    originalPerformance: 'Original devices .. Higher performance .. Better experience', buildNow: 'Build your PC now',
    searchPlaceholder: 'Search by product, brand or model ...', browseSections: 'Browse categories', allProducts: 'All products',
    latestProducts: 'Latest products', productResults: 'Product results', showAll: 'View all', brands: 'Brands', searchFilter: 'Search', brandFilter: 'Brand', categoryFilter: 'Category', show: 'Show', hide: 'Hide', clearFilter: 'Clear filter',
    compare: 'Compare products', clearCompare: 'Clear comparison', category: 'Category', brand: 'Brand', allCategories: 'All categories', allBrands: 'All brands', firstProduct: 'First product', secondProduct: 'Second product', chooseProduct: 'Choose a product', compareNow: 'Compare now',
    upgrade: 'Upgrade your PC', chooseSpec: 'Choose at least one specification to start suggestions.', footerPride: 'We value your trust', whatsapp: 'WhatsApp', instagram: 'Instagram', map: 'Location', facebook: 'Facebook',
    cart: 'Shopping cart', emptyCart: 'Your cart is empty', total: 'Total', checkout: 'Checkout', clearCart: 'Clear Cart', clearCartTitle: 'Clear Cart', clearCartMessage: 'Do you want to clear all products from the cart?', cancel: 'Cancel', close: 'Close', checkoutTitle: 'Checkout', fullName: 'Full name', phone: 'Phone number (07XXXXXXXXX)', chooseGovernorate: 'Choose governorate...', city: 'City / area', address: 'Detailed address', notes: 'Additional notes (optional)', confirmOrder: 'Confirm order, save, then open WhatsApp', orderNote: 'Your cart will stay intact if validation or saving fails.',
    details: 'Details', addToCart: 'Add to cart', notify: 'Notify me when available', available: 'Available', limited: 'Limited quantity', unavailable: 'Unavailable', builderOnlyLabel: 'Available with a PC build only', builderOnlyMessage: 'This product is available only with a PC build', account: 'Account & favorites', loginHint: 'Sign in to save favorites on this device.', google: 'Continue with Google', phoneOtp: 'Sign in with phone number', favorites: 'Favorites', open: 'Open', noFavorites: 'You have not added any favorites yet.', logout: 'Sign out',
    builderTitle: 'Build your PC', builderIntro: 'Choose published parts, see the total and compatibility check before adding the build to your cart.', parts: 'Build parts', savedBuild: 'Your choices are saved when you return to the store.', buildTotal: 'Build total', addBuild: 'Add build to cart', quote: 'Request a quote', backStore: 'Back to store', choosePart: 'Choose a part', searchPart: 'Search by name or model', quoteTitle: 'Build quote', copyQuote: 'Copy quote', shareWhatsApp: 'Share via WhatsApp', quoteNote: 'This quote may change and is not a confirmed purchase.', compatibility: 'Choose parts to check compatibility.', noPublished: 'No matching published products.', noDescription: 'No additional published description.', chatbot: 'SPIDER assistant', chatPlaceholder: 'Type your question...', chatbotWelcome: 'Welcome to SPIDER! Choose a question and I will help from published products.', noSections: 'No published categories yet.', noProducts: 'No published products match your search or filter.', noBrands: 'No brands found in published products.', noResults: 'No published results', tryAnother: 'Try another brand or model', selectedParts: 'parts', unknown: 'Unknown', change: 'Change', remove: 'Remove', clear: 'Clear', chooseProductNumber: 'Choose product', comparisonSameCategory: 'Choose two products from the same category for a fair comparison.', noSpecs: 'No published specifications for comparison.', notAvailable: 'Not available', showBrands: 'Show brands', hideBrands: 'Hide brands', builderCatalogTitle: 'Build products', builderSearch: 'Search by name or model', builderCategory: 'Category', builderBrand: 'Brand', chooseForBuild: 'Choose for this build', selectedForBuild: 'Selected', allParts: 'All parts', builderSummary: 'Build summary', builderHint: 'Your selected parts', productCount: 'products', notificationsSaved: 'The alert request was saved on this device. Sending needs an enabled service.', added: 'Product added to cart', buildAdded: 'Published parts were added to the cart.', sameProduct: 'The same product cannot be selected twice.'
  }
};

let language = localStorage.getItem(LANGUAGE_STORAGE_KEY) === 'en' ? 'en' : 'ar';
let theme = localStorage.getItem(THEME_STORAGE_KEY) === 'dark' ? 'dark' : 'light';
const t = (key) => I18N[language][key] || I18N.ar[key] || key;
const previewTranslation = (kind, item) => language === 'en'
  ? (item?.nameEn || item?.nameEnglish || item?.localizedText?.en || CATALOG_TRANSLATIONS[kind]?.[item?.id] || '')
  : (item?.nameAr || item?.localizedText?.ar || item?.name || '');
const productName = (p) => language === 'en' ? (previewTranslation('products', p) || p?.name || '') : (p?.nameAr || p?.localizedText?.ar || p?.name || '');
const categoryLabel = (c) => language === 'en' ? (previewTranslation('categories', c) || c?.name || '') : (c?.nameAr || c?.localizedText?.ar || c?.name || '');
const ATTRIBUTE_TRANSLATIONS = {
  'الأنوية': 'Cores', 'المسارات': 'Threads', 'الاتصال': 'Connectivity', 'التخزين': 'Storage',
  'التردد': 'Refresh Rate', 'معدل التحديث': 'Refresh Rate', 'الحجم': 'Size', 'حجم الشاشة': 'Screen Size', 'الدقة': 'Resolution',
  'الصوت': 'Audio', 'المنافذ': 'Ports', 'زمن الاستجابة': 'Response Time', 'نوع الإضاءة': 'Lighting Type', 'نوع الاضائة': 'Lighting Type', 'نوع الشاشة': 'Panel Type', 'الرام': 'RAM',
  'السرعة': 'Speed', 'السعة': 'Capacity', 'الشاشة': 'Display', 'الصوت المحيطي': 'Surround sound',
  'المعالج': 'Processor', 'المعمارية': 'Architecture', 'النوع': 'Type', 'ذاكرة الرسوميات': 'Graphics memory',
  'كرت الشاشة': 'Graphics card', 'منحنية': 'Curved', 'بوصة': 'inch'
};
const localizedAttribute = (value) => {
  if (typeof value === 'object') return value?.[language] || value?.ar || value?.en || '';
  return language === 'en' ? (ATTRIBUTE_TRANSLATIONS[String(value)] || value) : value;
};
function specificationEntries(product) {
  const source = product?.specifications ?? product?.specs;
  if (Array.isArray(source)) return source.map((item) => ({
    keyAr: String(item?.key_ar ?? item?.keyAr ?? item?.key ?? '').trim(),
    keyEn: String(item?.key_en ?? item?.keyEn ?? item?.key ?? '').trim(),
    valueAr: String(item?.value_ar ?? item?.valueAr ?? item?.value ?? '').trim(),
    valueEn: String(item?.value_en ?? item?.valueEn ?? item?.en ?? item?.value ?? '').trim()
  })).filter((item) => item.keyAr || item.keyEn || item.valueAr || item.valueEn);
  return Object.entries(source && typeof source === 'object' ? source : {}).map(([key, value]) => ({
    keyAr: key,
    keyEn: typeof value === 'object' ? String(value.key_en ?? value.keyEn ?? value.en ?? key) : '',
    valueAr: typeof value === 'object' ? String(value.value_ar ?? value.valueAr ?? value.ar ?? value.value ?? '') : String(value ?? ''),
    valueEn: typeof value === 'object' ? String(value.value_en ?? value.valueEn ?? value.en ?? value.value ?? '') : ''
  }));
}
const localizedSpecification = (item) => language === 'en'
  ? { key: item.keyEn || localizedAttribute(item.keyAr), value: item.valueEn || item.valueAr }
  : { key: item.keyAr || item.keyEn, value: item.valueAr || item.valueEn };
let activeProductDetailsId = null;

const DIRECT_TRANSLATIONS = {
  'عالم الإلكترونيات بين إيديك': ['The world of electronics in your hands', 'عالم الإلكترونيات بين إيديك'], 'أجهزة أصلية .. أداء أعلى .. تجربة أفضل': ['Original devices .. Higher performance .. Better experience', 'أجهزة أصلية .. أداء أعلى .. تجربة أفضل'], 'ابحث عن منتج، شركة أو موديل ...': ['Search by product, brand or model ...', 'ابحث عن منتج، شركة أو موديل ...'], 'ابنِ تجميعتك الآن': ['Build your PC now', 'ابنِ تجميعتك الآن'], 'اختياراتك محفوظة عند الرجوع إلى المتجر.': ['Your choices are saved when you return to the store.', 'اختياراتك محفوظة عند الرجوع إلى المتجر.'], 'اختر القطع لفحص التوافق.': ['Choose parts to check compatibility.', 'اختر القطع لفحص التوافق.'], 'العلامة': ['Brand', 'العلامة'], 'الضمان': ['Warranty', 'الضمان'], 'SPIDER BUILD LAB': ['SPIDER BUILD LAB', 'SPIDER BUILD LAB'], 'اختر القطع المنشورة فعلياً، وشاهد الإجمالي وفحص التوافق قبل إضافة التجميعة إلى السلة.': ['Choose published parts, see the total and compatibility check before adding the build to your cart.', 'اختر القطع المنشورة فعلياً، وشاهد الإجمالي وفحص التوافق قبل إضافة التجميعة إلى السلة.'],
  'سبايدر': ['Spider', 'سبايدر'], 'للإلكترونيات': ['Electronics', 'للإلكترونيات'], 'لوكو سبايدر للإلكترونيات': ['Spider Electronics logo', 'لوكو سبايدر للإلكترونيات'],
  'حسابي': ['Account', 'حسابي'], 'المفضلة': ['Favorites', 'المفضلة'], 'فتح السلة': ['Open cart', 'فتح السلة'], 'فتح قائمة الأقسام': ['Open categories', 'فتح قائمة الأقسام'], 'إغلاق القائمة': ['Close menu', 'إغلاق القائمة'], 'إغلاق السلة': ['Close cart', 'إغلاق السلة'], 'إغلاق': ['Close', 'إغلاق'],
  'أقسام المتجر': ['Store categories', 'أقسام المتجر'], 'جاري تحميل الأقسام...': ['Loading categories...', 'جاري تحميل الأقسام...'], 'انقر لعرض الأقسام': ['Click to show categories', 'انقر لعرض الأقسام'], 'أظهر': ['Show', 'أظهر'],
  'القسم': ['Category', 'القسم'], 'العلامة التجارية': ['Brand', 'العلامة التجارية'], 'المنتج الأول': ['First product', 'المنتج الأول'], 'المنتج الثاني': ['Second product', 'المنتج الثاني'], 'اختر المنتج الأول': ['Choose first product', 'اختر المنتج الأول'], 'اختر المنتج الثاني': ['Choose second product', 'اختر المنتج الثاني'], 'اختر منتجاً': ['Choose a product', 'اختر منتجاً'], 'اختر منتج المقارنة': ['Choose comparison product', 'اختر منتج المقارنة'], 'فلتر القسم': ['Category filter', 'فلتر القسم'], 'فلتر العلامة التجارية': ['Brand filter', 'فلتر العلامة التجارية'], 'ابحث بالاسم أو الموديل': ['Search by name or model', 'ابحث بالاسم أو الموديل'],
  'الفلتر': ['Filter', 'الفلتر'], 'المرشحات': ['Filter', 'الفلتر'], 'تخصيص النتائج': ['Refine results', 'تخصيص النتائج'], 'إعادة تعيين الكل': ['Reset all', 'إعادة تعيين الكل'], 'في المخزون فقط': ['In stock only', 'في المخزون فقط'], 'مقبس المعالج': ['CPU socket', 'مقبس المعالج'], 'عامل شكل اللوحة الأم': ['Motherboard form factor', 'عامل شكل اللوحة الأم'], 'تكنولوجيا الذاكرة': ['Memory technology', 'تكنولوجيا الذاكرة'], 'عائلة شرائح اللوحة الأم': ['Motherboard chipset family', 'عائلة شرائح اللوحة الأم'], 'عائلة المعالج': ['CPU family', 'عائلة المعالج'], 'لون': ['Color', 'لون'], 'نطاق السعر': ['Price range', 'نطاق السعر'], 'من السعر': ['Minimum price', 'من السعر'], 'إلى السعر': ['Maximum price', 'إلى السعر'], 'ترتيب حسب': ['Sort by', 'ترتيب حسب'], 'الأحدث': ['Newest', 'الأحدث'], 'الأقدم': ['Oldest', 'الأقدم'], 'السعر: من الأقل للأعلى': ['Price: low to high', 'السعر: من الأقل للأعلى'], 'السعر: من الأعلى للأقل': ['Price: high to low', 'السعر: من الأعلى للأقل'], 'عرض النتائج': ['Show results', 'عرض النتائج'], 'إعادة تعيين': ['Reset', 'إعادة تعيين'],
  'مقارنة المنتجات': ['Compare products', 'مقارنة المنتجات'], 'مسح المقارنة': ['Clear comparison', 'مسح المقارنة'], 'قارن الآن': ['Compare now', 'قارن الآن'], 'أحدث المنتجات': ['Latest products', 'أحدث المنتجات'], 'عرض الكل': ['View all', 'عرض الكل'], 'العلامات التجارية': ['Brands', 'العلامات التجارية'], 'إظهار': ['Show', 'إظهار'], 'إلغاء الفلتر': ['Clear filter', 'إلغاء الفلتر'], 'طوّر حاسبتك': ['Upgrade your PC', 'طوّر حاسبتك'],
  'تفاصيل المنتج': ['Product details', 'تفاصيل المنتج'], 'عرض سعر للتجميعة': ['Build quote', 'عرض سعر للتجميعة'], 'حسابي والمفضلة': ['Account & favorites', 'حسابي والمفضلة'], 'نبّهني عند التوفر': ['Notify me when available', 'نبّهني عند التوفر'], 'مساعد SPIDER': ['SPIDER assistant', 'مساعد SPIDER'], 'الموقع الجغرافي': ['Location', 'الموقع الجغرافي'], 'نعتز بثقتكم': ['We value your trust', 'نعتز بثقتكم'],
  'السلة فارغة': ['Your cart is empty', 'السلة فارغة'], 'المجموع الكلي': ['Total', 'المجموع الكلي'], 'إتمام الطلب': ['Checkout', 'إتمام الطلب'], 'إتمام الطلب': ['Checkout', 'إتمام الطلب'], 'عرض سعر': ['Quote', 'عرض سعر'], 'نسخ العرض': ['Copy quote', 'نسخ العرض'], 'مشاركة عبر واتساب': ['Share via WhatsApp', 'مشاركة عبر واتساب'], 'فتح': ['Open', 'فتح'], 'خروج': ['Sign out', 'خروج'], 'أضف للسلة': ['Add to cart', 'أضف للسلة'], 'التفاصيل': ['Details', 'التفاصيل'], 'إزالة من المفضلة': ['Remove from favorites', 'إزالة من المفضلة'], 'أضف للمفضلة': ['Add to favorites', 'أضف للمفضلة'], 'حفظ طلب التنبيه': ['Save alert request', 'حفظ طلب التنبيه'],
  'الاسم الكامل': ['Full name', 'الاسم الكامل'], 'رقم الهاتف (07XXXXXXXXX)': ['Phone number (07XXXXXXXXX)', 'رقم الهاتف (07XXXXXXXXX)'], 'اختر المحافظة...': ['Choose governorate...', 'اختر المحافظة...'], 'المدينة / المنطقة': ['City / area', 'المدينة / المنطقة'], 'العنوان التفصيلي': ['Detailed address', 'العنوان التفصيلي'], 'ملاحظات إضافية (اختياري)': ['Additional notes (optional)', 'ملاحظات إضافية (اختياري)'], 'تأكيد وحفظ الطلب ثم فتح واتساب': ['Confirm order, save, then open WhatsApp', 'تأكيد وحفظ الطلب ثم فتح واتساب'], 'لن تُفرغ السلة إذا فشل التحقق أو حفظ الطلب.': ['Your cart will stay intact if validation or saving fails.', 'لن تُفرغ السلة إذا فشل التحقق أو حفظ الطلب.'],
  'ابنِ تجميعتك': ['Build your PC', 'ابنِ تجميعتك'], 'قطع التجميعة': ['Build parts', 'قطع التجميعة'], 'إجمالي التجميعة': ['Build total', 'إجمالي التجميعة'], 'أضف التجميعة إلى السلة': ['Add build to cart', 'أضف التجميعة إلى السلة'], 'اطلب عرض سعر': ['Request a quote', 'اطلب عرض سعر'], 'العودة إلى المتجر': ['Back to store', 'العودة إلى المتجر'], 'اختر قطعة': ['Choose a part', 'اختر قطعة'], 'هذا عرض سعر قابل للتغير، وليس طلب شراء مؤكداً.': ['This quote may change and is not a confirmed purchase.', 'هذا عرض سعر قابل للتغير، وليس طلب شراء مؤكداً.'],
  'هلا بيك بـ SPIDER! اختار سؤالاً حتى أساعدك من المنتجات المنشورة.': ['Welcome to SPIDER! Choose a question and I will help from published products.', 'هلا بيك بـ SPIDER! اختار سؤالاً حتى أساعدك من المنتجات المنشورة.'], 'اكتب سؤالك...': ['Type your question...', 'اكتب سؤالك...'],
  'سبايدر للإلكترونيات': ['Spider Electronics', 'سبايدر للإلكترونيات'], 'تصفح الأقسام': ['Browse categories', 'تصفح الأقسام'], 'قائمة الأقسام': ['Categories menu', 'قائمة الأقسام'], 'اختصارات المتجر': ['Store shortcuts', 'اختصارات المتجر'], 'البحث عن المنتجات': ['Search products', 'البحث عن المنتجات'], 'العودة إلى متجر سبايدر': ['Back to Spider store', 'العودة إلى متجر سبايدر'], 'تجهيز ألعاب وكمبيوتر من سبايدر': ['Gaming and computer setup by Spider', 'تجهيز ألعاب وكمبيوتر من سبايدر'], 'تجميع حاسبة': ['PC build', 'تجميع حاسبة'], 'لوكو سبايدر': ['Spider logo', 'لوكو سبايدر'], 'مساعد سبايدر': ['Spider assistant', 'مساعد سبايدر'], 'فيسبوك': ['Facebook', 'فيسبوك'], 'واتساب': ['WhatsApp', 'واتساب'], 'إنستغرام': ['Instagram', 'إنستغرام'],
  'سلة المشتريات': ['Shopping cart', 'سلة المشتريات'], 'المجموع': ['Subtotal', 'المجموع'], 'التوصيل': ['Delivery', 'التوصيل'], 'الإجمالي': ['Total', 'الإجمالي'],
  'اختر مواصفة واحدة على الأقل لبدء الاقتراح.': ['Choose at least one specification to start suggestions.', 'اختر مواصفة واحدة على الأقل لبدء الاقتراح.'],
  'سيُحفظ الطلب على جهازك فقط ما لم تُفعّل خدمة إرسال من الأدمن.': ['The request is saved on your device unless an admin sending service is enabled.', 'سيُحفظ الطلب على جهازك فقط ما لم تُفعّل خدمة إرسال من الأدمن.'],
  'البحث في منتجات المقارنة': ['Search comparison products', 'البحث في منتجات المقارنة'], 'إرسال': ['Send', 'إرسال'], 'فتح مساعد سبايدر': ['Open Spider assistant', 'فتح مساعد سبايدر'],
  'تبديل اللغة': ['Switch language', 'تبديل اللغة'], 'جميع الأقسام': ['All Categories', 'جميع الأقسام'], 'النجف': ['Najaf', 'النجف'], 'بغداد': ['Baghdad', 'بغداد'], 'كربلاء': ['Karbala', 'كربلاء'], 'بابل': ['Babylon', 'بابل'], 'البصرة': ['Basra', 'البصرة'], 'أربيل': ['Erbil', 'أربيل'], 'أخرى': ['Other', 'أخرى']
};

function localizeDom() {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  nodes.forEach((node) => {
    const raw = node.nodeValue.trim();
    const pair = DIRECT_TRANSLATIONS[raw] || Object.values(DIRECT_TRANSLATIONS).find((item) => item.includes(raw));
    if (pair) node.nodeValue = node.nodeValue.replace(raw, language === 'en' ? pair[0] : pair[1]);
  });
  document.querySelectorAll('[placeholder],[aria-label],[title]').forEach((el) => ['placeholder','aria-label','title'].forEach((attr) => {
    const current = el.getAttribute(attr);
    const pair = DIRECT_TRANSLATIONS[current] || Object.values(DIRECT_TRANSLATIONS).find((item) => item.includes(current));
    if (pair) el.setAttribute(attr, language === 'en' ? pair[0] : pair[1]);
  }));
}

function applyAppearance() {
  document.documentElement.lang = language;
  document.documentElement.dir = language === 'en' ? 'ltr' : 'rtl';
  document.documentElement.dataset.theme = theme;
  document.documentElement?.setAttribute('data-theme', theme);
  document.body?.setAttribute('data-theme', theme);
  const page = document.body?.dataset.page;
  document.title = language === 'en'
    ? (page === 'builder' ? 'Build Your PC | Spider Electronics - Najaf' : page === 'upgrade' ? 'Upgrade Your PC | Spider Electronics - Najaf' : 'Spider Electronics | Electronics Store in Najaf')
    : (page === 'builder' ? 'ابنِ تجميعتك | سبايدر للإلكترونيات - النجف' : page === 'upgrade' ? 'طوّر حاسبتك | سبايدر للإلكترونيات - النجف' : 'سبايدر للإلكترونيات | متجر الإلكترونيات في النجف');
  const themeButton = $('themeToggle');
  const languageButton = $('languageToggle');
  if (themeButton) { themeButton.innerHTML = `<i class="fa-solid ${theme === 'dark' ? 'fa-sun' : 'fa-moon'}"></i>`; themeButton.title = theme === 'dark' ? t('themeLight') : t('themeDark'); themeButton.setAttribute('aria-label', themeButton.title); }
  if (languageButton) { languageButton.textContent = t('languageButton'); languageButton.title = language === 'ar' ? 'English' : 'العربية'; }
  localizeBuilderPage();
}

function localizeBuilderPage() {
  const page = document.body?.dataset.page;
  if (page === 'upgrade') {
    const text = { builderPageTitle: t('upgrade'), builderPageIntro: language === 'en' ? 'Enter your current PC specifications and choose suitable parts to upgrade it.' : 'أدخل مواصفات جهازك الحالي ثم اختر القطع المناسبة لترقيته.', upgradeTitle: t('upgrade'), upgradeIntro: language === 'en' ? 'Choose your current specifications, then browse suggested parts to improve performance.' : 'اختر مواصفات جهازك الحالي، ثم تصفح القطع المقترحة لترقية أدائه.', upgradeResultsTitle: language === 'en' ? 'Suggested upgrade parts' : 'القطع المقترحة للترقية', upgradeCatalogCategoryLabel: t('builderCategory'), upgradeCatalogBrandLabel: t('builderBrand') };
    Object.entries(text).forEach(([id, value]) => { const el = $(id); if (el) el.textContent = value; });
    const upgradeSearch = $('upgradeCatalogSearch'); if (upgradeSearch) { upgradeSearch.placeholder = t('builderSearch'); upgradeSearch.setAttribute('aria-label', t('builderSearch')); }
    return;
  }
  if (page !== 'builder') return;
  const text = { builderPageTitle: t('builderTitle'), builderPageIntro: language === 'en' ? 'Build a new PC from scratch, check compatibility, and add it to your cart.' : 'ابنِ حاسبتك الجديدة من الصفر، وافحص التوافق قبل إضافة التجميعة إلى السلة.', builderTitle: t('builderTitle'), builderIntro: language === 'en' ? 'Choose CPU, motherboard, memory and the rest of the parts step by step.' : 'اختر المعالج واللوحة والذاكرة وبقية القطع لبناء حاسبتك خطوة بخطوة.', builderCategoryLabel: t('builderCategory'), builderBrandLabel: t('builderBrand'), builderCatalogTitle: t('builderCatalogTitle'), builderSummaryTitle: t('builderSummary'), builderSummaryHint: t('builderHint') };
  Object.entries(text).forEach(([id, value]) => { const el = $(id); if (el) el.textContent = value; });
  const search = $('builderCatalogSearch'); if (search) { search.placeholder = t('builderSearch'); search.setAttribute('aria-label', t('builderSearch')); }
}

function setTheme(next = theme === 'dark' ? 'light' : 'dark') {
  theme = next === 'dark' ? 'dark' : 'light';
  localStorage.setItem(THEME_STORAGE_KEY, theme); applyAppearance();
}

function updateCanonicalUrl(url) {
  let link = document.querySelector('link[rel="canonical"]');
  if (!link) {
    link = document.createElement('link');
    link.rel = 'canonical';
    document.head.appendChild(link);
  }
  link.href = url;
}

function updateProductSchema(p) {
  if (!p) return;
  let scriptEl = document.getElementById('productSchema');
  if (!scriptEl) {
    scriptEl = document.createElement('script');
    scriptEl.id = 'productSchema';
    scriptEl.type = 'application/ld+json';
    document.head.appendChild(scriptEl);
  }
  const rawDesc = typeof p.description === 'string'
    ? p.description.trim()
    : (p.description?.ar || p.description?.en || '');
  const brandName = p.brand || 'Spider Electronics';
  const price = Number(p.price || p.public_price || p.customerPrice || 0);

  const schema = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    'name': productName(p),
    'image': imageFor(p) ? [imageFor(p)] : undefined,
    'description': rawDesc || `${productName(p)} متوفر في سبايدر للإلكترونيات في النجف، العراق.`,
    'sku': p.id,
    'brand': {
      '@type': 'Brand',
      'name': brandName
    },
    'category': p.categoryId || p.category,
    'offers': price > 0 ? {
      '@type': 'Offer',
      'url': `https://spidernajaf.com/?product=${encodeURIComponent(p.id)}`,
      'priceCurrency': 'IQD',
      'price': price,
      'itemCondition': 'https://schema.org/NewCondition',
      'availability': isAvailable(p) ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
      'seller': {
        '@type': 'ElectronicsStore',
        'name': 'سبايدر للإلكترونيات',
        'url': 'https://spidernajaf.com'
      }
    } : undefined
  };
  scriptEl.textContent = JSON.stringify(schema);
}

function clearProductSchema() {
  const scriptEl = document.getElementById('productSchema');
  if (scriptEl) scriptEl.remove();
}

function syncSeoMetadata() {
  const page = document.body?.dataset.page;
  if (page === 'builder') {
    document.title = language === 'en'
      ? 'Build Your PC | Spider Electronics - Najaf'
      : 'ابنِ تجميعتك | سبايدر للإلكترونيات - النجف';
    updateCanonicalUrl('https://spidernajaf.com/builder.html');
    return;
  }
  if (page === 'upgrade') {
    document.title = language === 'en'
      ? 'Upgrade Your PC | Spider Electronics - Najaf'
      : 'طوّر حاسبتك | سبايدر للإلكترونيات - النجف';
    updateCanonicalUrl('https://spidernajaf.com/upgrade.html');
    return;
  }

  if (activeProductDetailsId) {
    const product = state.products?.find((p) => p.id === activeProductDetailsId);
    if (product) {
      document.title = `${productName(product)} | سبايدر للإلكترونيات`;
      updateCanonicalUrl(`https://spidernajaf.com/?product=${encodeURIComponent(product.id)}`);
      return;
    }
  }

  if (state.filters?.category) {
    const KNOWN_CATEGORY_NAMES = {
      'cat-computers': language === 'en' ? 'Computers' : 'أجهزة الكمبيوتر',
      'cat-pc-parts': language === 'en' ? 'PC Parts' : 'مكونات الحاسوب الشخصي',
      'cat-cpus': language === 'en' ? 'Processors' : 'المعالجات',
      'cat-gpus': language === 'en' ? 'Graphics Cards' : 'كروت الشاشة',
      'cat-motherboards': language === 'en' ? 'Motherboards' : 'اللوحات الأم',
      'cat-ram': language === 'en' ? 'RAM' : 'الرامات',
      'cat-storage': language === 'en' ? 'Storage' : 'الهارد والتخزين',
      'cat-psu': language === 'en' ? 'Power Supplies' : 'مجهز الطاقة',
      'cat-cooling': language === 'en' ? 'Cooling Systems' : 'أنظمة التبريد',
      'cat-cases': language === 'en' ? 'Cases' : 'صندوق الحاسبة',
      'cat-monitors': language === 'en' ? 'Monitors' : 'الشاشات وأجهزة العرض',
      'cat-printers': language === 'en' ? 'Printers & Scanners' : 'الطابعات والماسحات الضوئية',
      'cat-network': language === 'en' ? 'Networking' : 'الشبكات',
      'cat-security': language === 'en' ? 'Cameras & Security' : 'الكاميرات وأنظمة الأمان',
      'cat-power': language === 'en' ? 'Power' : 'الطاقة',
      'cat-accessories': language === 'en' ? 'Accessories' : 'ملحقات الكمبيوتر'
    };
    const cat = state.categories?.find((c) => c.id === state.filters.category);
    const catName = cat ? categoryLabel(cat) : (KNOWN_CATEGORY_NAMES[state.filters.category] || '');
    if (catName) {
      document.title = `${catName} | ${language === 'en' ? 'Spider Electronics' : 'سبايدر للإلكترونيات'}`;
    }
    updateCanonicalUrl(`https://spidernajaf.com/?category=${encodeURIComponent(state.filters.category)}`);
    return;
  }

  document.title = language === 'en'
    ? 'Spider Electronics | Electronics Store in Najaf'
    : 'سبايدر للإلكترونيات | متجر الإلكترونيات في النجف';
  updateCanonicalUrl('https://spidernajaf.com/');
}

function setLanguage(next = language === 'ar' ? 'en' : 'ar') {
  language = next === 'en' ? 'en' : 'ar';
  localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
  applyAppearance();
  applySettings(state.settings);
  renderCategories(); renderProducts(); renderBrands(); renderUpgrade(); renderBuilder();
  populateCompareFilters(); updateCompareView(); renderCart(); renderAccount();
  localizeDom();
  if (activeProductDetailsId && isProductDetailOpen()) openProductDetails(activeProductDetailsId, { pushHistory: false });
}

function bindAppearanceEvents() {
  $('themeToggle')?.addEventListener('click', () => setTheme());
  $('languageToggle')?.addEventListener('click', () => setLanguage());
  applyAppearance();
}

let deliveryFee = 0;
let lowStockThreshold = 3;
let authUser = null;
let scrollLockDepth = 0;
let lockedScrollY = 0;

// ===== Utilities =====
const $ = (id) => document.getElementById(id);
const englishDigits = (v) => String(v ?? '').replace(/[٠-٩۰-۹]/g, (digit) => {
  const code = digit.charCodeAt(0);
  return String(code >= 0x06f0 ? code - 0x06f0 : code - 0x0660);
});
const esc = (v) => englishDigits(v).replace(/[&<>'"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[c]));
const builderOnlyLabelMarkup = () => `<span class="builder-only-label">${esc(t('builderOnlyLabel'))}</span>`;
const normalizePricingTier = (profile) => {
  const tier = String(profile?.pricing_tier || profile?.accountType || 'public').toLowerCase();
  return tier === 'wholesale' || tier === 'special' ? tier : 'public';
};
const validPrice = (value) => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
};
const productPriceRule = (product) => {
  const config = state.settings?.pricingConfig || {};
  // One transparent rule for every product: historic per-category/per-product
  // overrides and special rounding are intentionally ignored.
  return { percentAdjustment: Number(config.site?.percentAdjustment) || 0, forceHide: config.forceHideAll === true || product?.pricingOverride?.hidePrice === true };
};
const priceInfo = (product, profile = null) => {
  if (Object.prototype.hasOwnProperty.call(product || {}, 'priceVisible')) {
    const price = validPrice(product.customerPrice);
    return { price: price ?? 0, visible: product.priceVisible === true && price !== null, base: null, rule: {}, purchasable: product.priceVisible === true && price !== null };
  }
  const tier = normalizePricingTier(profile);
  const privatePrice = state.privatePrices?.[product?.id] || {};
  const publicPrice = validPrice(product?.basePrice ?? product?.public_price ?? product?.retail_price ?? product?.price);
  const tierPrice = tier === 'wholesale'
    ? validPrice(privatePrice.wholesale_price ?? privatePrice.wholesalePrice)
    : tier === 'special' ? validPrice(privatePrice.special_price ?? privatePrice.specialPrice) : null;
  const base = tierPrice ?? publicPrice ?? 0;
  const rule = productPriceRule(product);
  const adjusted = Math.round(base * (1 + (Number(rule.percentAdjustment) || 0) / 100));
  const price = validPrice(adjusted) ?? 0;
  const visible = rule.forceHide !== true && price > 0;
  return { price, visible, base, rule, purchasable: visible };
};
const getEffectivePrice = (product, profile = null) => priceInfo(product, profile).price;
const formatPrice = (value) => `${Number(value || 0).toLocaleString('en-IQ')} د.ع`;
const productPrice = (product) => getEffectivePrice(product, state.accountProfile);
const unspecifiedPriceLabel = () => '';
const productPriceMarkup = (product, value = productPrice(product)) => {
  const info = priceInfo(product);
  if (!info.purchasable || !validPrice(value)) return '';
  return formatPrice(value);
};
const canPurchaseProduct = (product) => isAvailable(product) && priceInfo(product).purchasable;
const builderPriceDetails = (product) => {
  const basePrice = productPrice(product);
  return { basePrice, discount: 0, finalPrice: basePrice };
};
const builderProductPrice = (product) => builderPriceDetails(product).finalPrice;
const builderPriceMarkup = (product, variant = 'catalog') => {
  const details = builderPriceDetails(product);
  const priceClass = variant === 'part' ? 'builder-part-price' : 'builder-product-price';
  return `<div class="${priceClass}"><strong>${productPriceMarkup(product, details.basePrice)}</strong></div>`;
};
const normalizeWhatsApp = (v) => String(v || '').replace(/[^0-9]/g, '').replace(/^00/, '');
const storeWhatsAppNumber = () => normalizeWhatsApp(state.settings.storeWhatsApp || state.settings.whatsappNumber || state.settings.whatsapp || state.settings.storePhone || '9647805700503');
const setReceiptShareMode = () => {
  const button = $('whatsappOrderBtn');
  const note = $('receiptWhatsappNote');
  if (button) button.innerHTML = `<i class="fa-brands fa-whatsapp"></i> ${language === 'en' ? 'Open WhatsApp' : 'فتح واتساب'}`;
  if (note) note.textContent = language === 'en'
    ? 'A prepared text message will open in WhatsApp. Opening it does not confirm it was sent.'
    : 'ستُفتح رسالة نصية جاهزة في واتساب؛ فتحها لا يعني تأكيد الإرسال.';
};
const safeUrl = (v) => { try { const u = new URL(String(v || '').trim()); return ['http:', 'https:'].includes(u.protocol) ? u.href : ''; } catch { return ''; } };
const productStock = (p) => p?.stockQuantity ?? p?.stock;
const isAvailable = (p) => p && p.inStock !== false && (productStock(p) === undefined || Number(productStock(p)) > 0);
const stockLabel = (p) => { if (!isAvailable(p)) return [t('unavailable'), 'out']; const s = productStock(p); if (s !== undefined && Number(s) <= lowStockThreshold) return [t('limited'), 'limited']; return [t('available'), 'in']; };
const imageFor = (p) => {
  const images = Array.isArray(p?.images) ? p.images.filter(Boolean).slice(0, 5) : [];
  return images.length ? images[0] : (p?.image || 'images/default-product.svg?v=2');
};
const categoryName = (id) => categoryLabel(state.categories.find((c) => c.id === id)) || id || (language === 'en' ? 'Unknown' : 'غير محدد');
function categoryOrderValue(category) {
  const value = Number(category?.order);
  return Number.isFinite(value) && value > 0 ? value : Number.MAX_SAFE_INTEGER;
}
function compareCategoryOrder(a, b) {
  const diff = categoryOrderValue(a) - categoryOrderValue(b);
  return diff !== 0 ? diff : String(a?.id || '').localeCompare(String(b?.id || ''));
}
function orderedCategories(categories = state.categories) {
  return [...categories]
    .filter((cat) => cat && cat.enabled !== false && cat.isHidden !== true)
    .sort(compareCategoryOrder);
}
function normalizeCategoryRecord(id, value) {
  return { id: String(id), ...(value && typeof value === 'object' ? value : {}) };
}
function categoryParentId(category) {
  if (!category) return null;
  const value = Object.prototype.hasOwnProperty.call(category, 'parentId') ? category.parentId : (category.parentCategory ?? category.parent);
  return value === undefined || value === null || value === '' ? null : String(value);
}
function categoryChildren(parentId, categories = state.categories) {
  return orderedCategories(categories).filter((category) => categoryParentId(category) === String(parentId));
}
function categoryIsTopLevel(category, categories = state.categories) {
  return !categoryParentId(category);
}
function categorySiblings(parentId, categories = state.categories) {
  return orderedCategories(categories.filter((category) => categoryParentId(category) === (parentId || null)));
}
function sidebarCategories() {
  const visible = orderedCategories();
  const topLevel = visible.filter((category) => categoryIsTopLevel(category, visible));
  return topLevel.map((parent) => ({
    ...parent,
    children: categoryChildren(parent.id, visible).filter((child) => child.id !== parent.id).sort(compareCategoryOrder),
  }));
}
const categoryIdFor = (p) => p?.categoryId || p?.category || '';
const productText = (p) => [productName(p), p?.name, p?.nameAr, p?.nameEn, p?.brand, p?.model, categoryName(categoryIdFor(p)), typeof p?.description === 'object' ? p.description.ar : p?.description, typeof p?.description === 'object' ? p.description.en : '', ...specificationEntries(p).flatMap((item) => [item.keyAr, item.keyEn, item.valueAr, item.valueEn])].filter(Boolean).join(' ').toLowerCase();
const showToast = (msg) => { const t = $('toast'); if (!t) return; t.textContent = englishDigits(msg); t.classList.add('show'); clearTimeout(showToast._t); showToast._t = setTimeout(() => t.classList.remove('show'), 2800); };
function setScrollLock(locked) {
  if (locked) {
    if (scrollLockDepth++ > 0) return;
    lockedScrollY = window.scrollY;
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
    document.documentElement.style.setProperty('--scrollbar-width', `${scrollbarWidth}px`);
    document.body.classList.add('overlay-open');
    document.body.style.top = `-${lockedScrollY}px`;
    return;
  }
  if (scrollLockDepth === 0 || --scrollLockDepth > 0) return;
  const restoreScrollY = lockedScrollY;
  const root = document.documentElement;
  const previousScrollBehavior = root.style.scrollBehavior;
  // html{scroll-behavior:smooth} must not animate the lock restore.
  root.style.scrollBehavior = 'auto';
  document.body.classList.remove('overlay-open');
  document.body.style.top = '';
  root.style.removeProperty('--scrollbar-width');
  void document.body.offsetHeight;
  root.scrollTop = restoreScrollY;
  document.body.scrollTop = restoreScrollY;
  window.scrollTo({ left: 0, top: restoreScrollY, behavior: 'auto' });
  requestAnimationFrame(() => { root.style.scrollBehavior = previousScrollBehavior; });
}
function isProductDetailOpen() {
  if ($('productPage') && !$('productPage').classList.contains('hidden')) return true;
  return !!$('productDetailsModal')?.classList.contains('open');
}
const modal = (id, open) => {
  const element = $(id);
  if (!element) return;
  const wasOpen = element.classList.contains('open');
  element.classList.toggle('open', open);
  if (open && !wasOpen) setScrollLock(true);
  if (!open && wasOpen) {
    setScrollLock(false);
    if (id === 'productDetailsModal') {
      activeProductDetailsId = null;
      state.pendingProductId = null;
      clearProductSchema();
      const currentQuery = new URLSearchParams(location.search);
      if (currentQuery.has('product') || currentQuery.has('id')) {
        currentQuery.delete('product');
        currentQuery.delete('id');
        const qStr = currentQuery.toString();
        const nextUrl = `${location.pathname}${qStr ? `?${qStr}` : ''}${location.hash}`;
        history.replaceState(null, '', nextUrl);
      }
      syncSeoMetadata();
    }
  }
};

// ===== Category fallbacks =====
// Firebase keeps any valid custom image URL. These local GitHub-hosted assets
// are used only when that URL is absent or fails to load.

// ===== Category Icons =====
// All categories (including Dash Cam & Power) use clean transparent flat teal SVG icons matching the reference style.
const CATEGORY_ASSET_VERSION = '20261118-studio-v3';
const CATEGORY_FLAT_VERSION = '20261125-flat-v3';
const PRESERVED_STUDIO_ASSETS = new Set();

const CATEGORY_ID_TO_ASSET = {
  // Top-Level Categories
  'cat-computers': 'computers',
  'cat-pc-parts': 'pc-parts',
  'cat-security': 'security',
  'cat-printers': 'printers',
  'cat-monitors': 'monitors',
  'cat-network': 'network',
  'cat-power': 'power',
  'cat-accessories': 'accessories',

  // PC Parts Subcategories
  'cat-storage': 'storage',
  'cat-ram': 'motherboards',
  'cat-motherboards': 'motherboards',
  'cat-cpus': 'pc-parts',
  'cat-cases': 'cases',
  'cat-psu': 'power',
  'cat-cooling': 'cooling',
  'cat-gpus': 'gpus',

  // Dedicated Peripherals & Hardware Subcategories
  'cat-headsets': 'headsets',
  'cat-headphones': 'headsets',
  'cat-mice': 'mice',
  'cat-chairs': 'chairs',
  'cat-desks': 'desks',
  'cat-microphones': 'microphones',
  'cat-mics': 'microphones',
  'cat-dashcam': 'dashcam',
  'cat-cables': 'cables',
  'cat-adapters': 'adapters',
  'cat-chargers': 'chargers',
  'cat-bags': 'bags',
  'cat-other': 'other'
};

function categoryAssetUrl(assetName, variant = 'home', format = 'png') {
  if (!PRESERVED_STUDIO_ASSETS.has(assetName)) {
    return `assets/category-flat/${assetName}.svg?v=${CATEGORY_FLAT_VERSION}`;
  }
  return `images/categories/${variant}/${assetName}-${variant}.${format}?v=${CATEGORY_ASSET_VERSION}`;
}

const HOMEPAGE_CATEGORY_ICONS = Object.fromEntries(
  Object.entries(CATEGORY_ID_TO_ASSET).map(([id, asset]) => [id, categoryAssetUrl(asset, 'home', 'png')])
);

const SIDEBAR_CATEGORY_ICONS = Object.fromEntries(
  Object.entries(CATEGORY_ID_TO_ASSET).map(([id, asset]) => [id, categoryAssetUrl(asset, 'menu', 'png')])
);

const UNIFIED_CATEGORY_ICONS = HOMEPAGE_CATEGORY_ICONS;
const CUSTOM_ICONS = HOMEPAGE_CATEGORY_ICONS;
const SIDEBAR_ICONS = SIDEBAR_CATEGORY_ICONS;

const FALLBACK_KEYWORDS = [
  ['سماعة', 'headsets'], ['سماعات', 'headsets'], ['headset', 'headsets'], ['headphone', 'headsets'],
  ['ماوس', 'mice'], ['ماوسات', 'mice'], ['فأرة', 'mice'], ['mouse', 'mice'], ['mice', 'mice'],
  ['كرسي', 'chairs'], ['كراسي', 'chairs'], ['chair', 'chairs'],
  ['طاولة', 'desks'], ['طاولات', 'desks'], ['desk', 'desks'], ['table', 'desks'],
  ['مايك', 'microphones'], ['مايكرفون', 'microphones'], ['ميكروفون', 'microphones'], ['mic', 'microphones'],
  ['تخزين', 'storage'], ['خارجي', 'storage'], ['خارحي', 'storage'], ['ssd', 'storage'], ['hdd', 'storage'], ['storage', 'storage'],
  ['سيار', 'dashcam'], ['داش', 'dashcam'], ['dashcam', 'dashcam'],
  ['كامير', 'security'], ['امان', 'security'], ['أمان', 'security'], ['مراقب', 'security'], ['security', 'security'],
  ['تبريد', 'cooling'], ['cooling', 'cooling'], ['cooler', 'cooling'],
  ['طاقة', 'power'], ['ups', 'power'], ['psu', 'power'], ['مجهز', 'power'], ['power', 'power'],
  ['كيبل', 'cables'], ['كيبلات', 'cables'], ['كابل', 'cables'], ['cable', 'cables'],
  ['تحويل', 'adapters'], ['تحويلات', 'adapters'], ['وصل', 'adapters'], ['adapter', 'adapters'], ['hub', 'adapters'],
  ['شاحن', 'chargers'], ['شواحن', 'chargers'], ['محول', 'chargers'], ['محولات', 'chargers'], ['charger', 'chargers'],
  ['حقيب', 'bags'], ['حقائب', 'bags'], ['شنط', 'bags'], ['bag', 'bags'], ['backpack', 'bags'],
  ['شاش', 'monitors'], ['monitor', 'monitors'], ['screen', 'monitors'],
  ['طابع', 'printers'], ['printer', 'printers'], ['ماسح', 'printers'],
  ['كيس', 'cases'], ['case', 'cases'], ['صندوق', 'cases'],
  ['لوح', 'motherboards'], ['مذربورد', 'motherboards'], ['motherboard', 'motherboards'],
  ['كرت', 'gpus'], ['gpu', 'gpus'], ['graphics', 'gpus'],
  ['معالج', 'pc-parts'], ['cpu', 'pc-parts'], ['مكونات', 'pc-parts'],
  ['رام', 'motherboards'], ['ram', 'motherboards'], ['ذاكر', 'motherboards'],
  ['كمبيوتر', 'computers'], ['حاسوب', 'computers'], ['حاسب', 'computers'], ['لابتوب', 'computers'], ['computer', 'computers'], ['laptop', 'computers'],
  ['شبك', 'network'], ['network', 'network'],
  ['ملحق', 'accessories'], ['إكسسوار', 'accessories'], ['اكسسوار', 'accessories'],
  ['اخرى', 'other'], ['أخرى', 'other'], ['other', 'other']
];

function resolveCategoryAssetKey(cat) {
  if (cat?.id && CATEGORY_ID_TO_ASSET[cat.id]) {
    return CATEGORY_ID_TO_ASSET[cat.id];
  }
  const key = `${cat?.id || ''} ${cat?.name || ''} ${cat?.nameAr || ''}`.toLowerCase();
  for (const [keyword, asset] of FALLBACK_KEYWORDS) {
    if (key.includes(keyword)) return asset;
  }
  return 'other';
}

function isPreservedStudioCategory(cat) {
  return PRESERVED_STUDIO_ASSETS.has(resolveCategoryAssetKey(cat));
}

function categoryFallback(cat, variant = 'home', format = 'png') {
  const isMenu = variant === 'menu';
  const assetKey = resolveCategoryAssetKey(cat);
  return categoryAssetUrl(assetKey, isMenu ? 'menu' : 'home', format);
}

function resolveCategoryImage(cat, variant = 'home') {
  const isMenu = variant === 'menu';
  const assetKey = resolveCategoryAssetKey(cat);
  if (!PRESERVED_STUDIO_ASSETS.has(assetKey)) {
    return categoryAssetUrl(assetKey, isMenu ? 'menu' : 'home', 'svg');
  }
  // Preserved studio categories (Dash Cam & Power) keep their exact existing resolution
  if (cat?.image && typeof cat.image === 'string' && cat.image.trim()) {
    const trimmed = cat.image.trim();
    if (!trimmed.includes('category-modern') && !trimmed.includes('category-fallbacks')) {
      if (trimmed.startsWith('images/categories/') && !trimmed.includes('?')) {
        return `${trimmed}?v=${CATEGORY_ASSET_VERSION}`;
      }
      return trimmed;
    }
  }
  return categoryAssetUrl(assetKey, isMenu ? 'menu' : 'home', 'png');
}

function resolveCategoryWebp(cat, variant = 'home') {
  const assetKey = resolveCategoryAssetKey(cat);
  if (!PRESERVED_STUDIO_ASSETS.has(assetKey)) return null;
  const customImg = (cat?.image && !cat.image.includes('category-modern') && !cat.image.includes('category-fallbacks')) ? cat.image : null;
  if (customImg) return null;
  const isMenu = variant === 'menu';
  return categoryAssetUrl(assetKey, isMenu ? 'menu' : 'home', 'webp');
}

// Preserved categories (Dash Cam & Power) keep studio compositions.
// Other categories use clean transparent flat teal SVG icons.
function sidebarCategoryIcon(cat) {
  const isPreserved = isPreservedStudioCategory(cat);
  const unified = resolveCategoryImage(cat, 'menu');
  const fallback = categoryFallback(cat, 'menu', 'png');
  const webpSrc = resolveCategoryWebp(cat, 'menu');
  const iconClass = isPreserved ? 'sidebar-category-icon' : 'sidebar-category-icon is-flat-icon';
  if (unified) {
    if (webpSrc) {
      return `<picture class="sidebar-category-picture" style="display:contents;"><source type="image/webp" srcset="${esc(webpSrc)}"><img class="${iconClass}" src="${esc(unified)}" alt="" aria-hidden="true" onerror="this.onerror=null;this.src='${esc(fallback)}'"></picture>`;
    }
    return `<img class="${iconClass}" src="${esc(unified)}" alt="" aria-hidden="true" onerror="this.onerror=null;this.src='${esc(fallback)}'">`;
  }
  const key = `${cat?.id || ''} ${cat?.name || ''} ${cat?.nameAr || ''}`.toLowerCase();
  const icon = key.includes('network') || key.includes('شبك') ? 'fa-circle-nodes'
    : key.includes('power') || key.includes('طاقة') || key.includes('psu') ? 'fa-power-off'
      : key.includes('accessor') || key.includes('ملحق') ? 'fa-keyboard'
        : (cat?.icon || 'fa-folder');
  return `<i class="fa-solid ${esc(icon)} sidebar-category-fa"></i>`;
}

// ===== Product category matching =====
function productCategoryMatch(product, categoryId) {
  if (!categoryId) return true;
  const selected = state.categories.find((c) => c.id === categoryId);
  const pc = categoryIdFor(product);
  return pc === categoryId ||
    selected?.subcategoryIds?.includes(pc) ||
    categoryParentId(state.categories.find((c) => c.id === pc)) === String(categoryId);
}

const CANONICAL_BRAND_NAMES = Object.freeze({
  asus: 'ASUS',
  'tp-link': 'TP-Link',
  kingston: 'Kingston',
  gigabyte: 'Gigabyte',
  msi: 'MSI',
  intel: 'Intel'
});

function normalizeBrandKey(value) {
  return String(value || '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function canonicalBrandName(value) {
  const raw = String(value || '').normalize('NFKC').trim();
  return CANONICAL_BRAND_NAMES[normalizeBrandKey(raw)] || raw;
}

function canonicalBrandRecords(products) {
  const grouped = new Map();
  (products || []).forEach((product) => {
    const raw = String(product?.brand || '').normalize('NFKC').trim();
    const key = normalizeBrandKey(raw);
    if (!key) return;
    const record = grouped.get(key) || { key, first: raw, count: 0, values: new Map() };
    record.count += 1;
    record.values.set(raw, (record.values.get(raw) || 0) + 1);
    grouped.set(key, record);
  });
  if (state.brandLogos && typeof state.brandLogos === 'object') {
    Object.keys(state.brandLogos).forEach((key) => {
      const normalizedKey = normalizeBrandKey(key);
      if (normalizedKey && !grouped.has(normalizedKey)) {
        grouped.set(normalizedKey, { key: normalizedKey, first: key, count: 0, values: new Map([[key, 1]]) });
      }
    });
  }
  return [...grouped.values()].map((record) => ({
    key: record.key,
    name: CANONICAL_BRAND_NAMES[record.key] || [...record.values.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || record.first,
    count: record.count
  })).sort((a, b) => a.name.localeCompare(b.name));
}

function brandMatches(value, selected) {
  return !selected || normalizeBrandKey(value) === normalizeBrandKey(selected);
}

function parseTimestampValue(val) {
  if (val == null) return null;
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
    return val > 1e11 ? val : val * 1000;
  }
  if (typeof val === 'object') {
    const s = val.seconds ?? val._seconds;
    if (typeof s === 'number' && Number.isFinite(s) && s > 0) {
      const ns = val.nanoseconds ?? val._nanoseconds ?? 0;
      return Math.round(s * 1000 + ns / 1e6);
    }
    if (typeof val.toDate === 'function') {
      try {
        const t = val.toDate().getTime();
        if (Number.isFinite(t) && t > 0) return t;
      } catch {}
    }
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (/^\d+$/.test(trimmed)) {
      const num = Number(trimmed);
      if (Number.isFinite(num) && num > 0) return num > 1e11 ? num : num * 1000;
    }
    const parsed = Date.parse(trimmed);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

const PUSH_CHARS = '-0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz';
function parseFirebasePushIdTimestamp(id) {
  if (typeof id !== 'string' || id.length < 8) return null;
  let time = 0;
  for (let i = 0; i < 8; i++) {
    const idx = PUSH_CHARS.indexOf(id.charAt(i));
    if (idx === -1) return null;
    time = time * 64 + idx;
  }
  return (time > 1577836800000 && time < 2524608000000) ? time : null;
}

function productCreationTime(product) {
  if (!product) return 0;
  for (const key of ['createdAt', 'created_at', 'publishedAt', 'published_at', 'updatedAt', 'updated_at', 'timestamp']) {
    const parsed = parseTimestampValue(product[key]);
    if (parsed !== null) return parsed;
  }
  const pushTime = parseFirebasePushIdTimestamp(product.id);
  if (pushTime !== null) return pushTime;
  const match = String(product.id || '').match(/product-(\d{12,14})/);
  if (match) {
    const num = Number(match[1]);
    if (Number.isFinite(num) && num > 0) return num;
  }
  return 0;
}

function emptyCatalogFilters() {
  return {
    category: '', brands: [], sockets: [], formFactors: [], memoryTypes: [],
    chipsets: [], cpuFamilies: [], colors: [], search: '', minPrice: null,
    maxPrice: null, sort: 'newest', inStockOnly: false
  };
}

const CATALOG_FACETS = Object.freeze([
  { key: 'sockets', root: 'catalogSocketFilters', section: 'catalogSocketSection', param: 'sockets', aliases: ['socket', 'المقبس'], paths: [['compatibility', 'socket'], ['socket']] },
  { key: 'formFactors', root: 'catalogFormFactorFilters', section: 'catalogFormFactorSection', param: 'formFactors', aliases: ['form factor', 'formfactor', 'عامل الشكل'], paths: [['formFactor'], ['form_factor']] },
  { key: 'memoryTypes', root: 'catalogMemoryTypeFilters', section: 'catalogMemoryTypeSection', param: 'memoryTypes', aliases: ['memory type', 'نوع الذاكرة'], paths: [['memoryType'], ['memory_type']] },
  { key: 'chipsets', root: 'catalogChipsetFilters', section: 'catalogChipsetSection', param: 'chipsets', aliases: ['chipset', 'الشرائح', 'الشريحة'], paths: [['chipset']] },
  { key: 'cpuFamilies', root: 'catalogCpuFamilyFilters', section: 'catalogCpuFamilySection', param: 'cpuFamilies', aliases: ['cpu family', 'processor family', 'عائلة المعالج'], paths: [['cpuFamily'], ['cpu_family']] },
  { key: 'colors', root: 'catalogColorFilters', section: 'catalogColorSection', param: 'colors', aliases: ['color', 'colour', 'اللون'], paths: [['color'], ['colour']] }
]);

function catalogFacetValueKey(value) {
  return String(value || '').normalize('NFKC').trim().toLocaleLowerCase();
}

function catalogFacetValues(product, facet) {
  const values = new Map();
  const add = (displayValue, canonicalValue = displayValue) => {
    const label = String(displayValue || '').trim();
    const key = catalogFacetValueKey(canonicalValue);
    if (key && label && !values.has(key)) values.set(key, { key, label });
  };
  facet.paths.forEach((path) => {
    let value = product;
    path.forEach((segment) => { value = value?.[segment]; });
    if (Array.isArray(value)) value.forEach(add); else add(value);
  });
  specificationEntries(product).forEach((item) => {
    const specKey = `${item.keyAr} ${item.keyEn}`.toLocaleLowerCase();
    if (facet.aliases.some((alias) => specKey.includes(alias))) {
      add(language === 'en' ? (item.valueEn || item.valueAr) : (item.valueAr || item.valueEn), item.valueEn || item.valueAr);
    }
  });
  return [...values.values()];
}

function productMatchesCatalogFacet(product, facet, selectedValues) {
  if (!selectedValues?.length) return true;
  const choices = new Set(catalogFacetValues(product, facet).map((value) => value.key));
  return selectedValues.some((value) => choices.has(catalogFacetValueKey(value)));
}

function catalogFacetLabel(facet, value) {
  const key = catalogFacetValueKey(value);
  for (const product of state.products) {
    const match = catalogFacetValues(product, facet).find((item) => item.key === key);
    if (match) return match.label;
  }
  return value;
}

function filteredProducts() {
  const { category, brands = [], search, minPrice, maxPrice, sort, inStockOnly = false } = state.filters;
  // Empty and malformed values are intentionally not interpreted as zero.
  // Validation happens before state is committed, but these guards also keep a
  // malformed URL or future caller from affecting catalog visibility.
  const min = parseOptionalPrice(minPrice);
  const max = parseOptionalPrice(maxPrice);
  const result = state.products.filter((p) => {
    const info = priceInfo(p);
    // A price-on-request item remains in results but is never compared or
    // sorted using a private/original price.
    // Products without a real price remain discoverable, but never match a
    // numerical range and are never treated as zero.
    const hasPrice = info.purchasable && Number.isFinite(info.price) && info.price > 0;
    const priceMatches = (min === null && max === null)
      ? true
      : (hasPrice && (min === null || info.price >= min) && (max === null || info.price <= max));
    return productCategoryMatch(p, category) &&
    (!brands.length || brands.some((brand) => brandMatches(p.brand, brand))) &&
    CATALOG_FACETS.every((facet) => productMatchesCatalogFacet(p, facet, state.filters[facet.key])) &&
    (!inStockOnly || isAvailable(p)) &&
    (!search || productText(p).includes(search.toLowerCase())) && priceMatches;
  });
  if (sort === 'price-asc' || sort === 'price-desc') {
    result.sort((a, b) => {
      const ap = priceInfo(a), bp = priceInfo(b);
      if (!ap.purchasable && !bp.purchasable) return 0;
      if (!ap.purchasable) return 1;
      if (!bp.purchasable) return -1;
      const priceDiff = sort === 'price-asc' ? ap.price - bp.price : bp.price - ap.price;
      if (priceDiff !== 0) return priceDiff;
      return productCreationTime(b) - productCreationTime(a);
    });
  } else if (sort === 'oldest') {
    result.sort((a, b) => {
      const diff = productCreationTime(a) - productCreationTime(b);
      if (diff !== 0) return diff;
      return String(a.id).localeCompare(String(b.id));
    });
  } else {
    result.sort((a, b) => {
      const diff = productCreationTime(b) - productCreationTime(a);
      if (diff !== 0) return diff;
      return String(b.id).localeCompare(String(a.id));
    });
  }
  return result;
}

// ===== Settings =====
function applySettings(settings = {}) {
  state.settings = settings || {};
  state.brandLogos = settings.brandLogos && typeof settings.brandLogos === 'object' ? settings.brandLogos : {};
  deliveryFee = Number(settings.deliveryFee || 0);
  lowStockThreshold = Number(settings.lowStockThreshold ?? 3);

  const storeName = String(language === 'en' ? (settings.storeNameEn || 'Spider Electronics') : (settings.storeNameAr || settings.storeName || 'سبايدر للإلكترونيات'));
  const [name, ...tagline] = storeName.split(' ');
  if ($('brandName')) $('brandName').textContent = englishDigits(name || (language === 'en' ? 'Spider' : 'سبايدر'));
  if ($('brandTagline')) $('brandTagline').textContent = englishDigits(tagline.join(' ') || t('electronics'));

  if (settings.logoUrl && safeUrl(settings.logoUrl) && $('brandLogo')) $('brandLogo').src = settings.logoUrl;
  if ($('brandsGrid')) renderBrands();
  // The approved storefront hero copy is intentionally not overwritten by
  // optional admin settings. Product, category, image, and store data remain live.
  const chat = settings.chatbotSettings || settings;
  const defaults = { welcomeMessageAr: 'هلا بيك في سبايدر 👋\nشلون أگدر أساعدك اليوم؟', welcomeMessageEn: 'Welcome to SPIDER 👋\nHow can I help you today?', suggestion1Ar: 'أريد أبني تجميعة', suggestion1En: 'I want to build a PC', suggestion2Ar: 'أبحث عن منتج', suggestion2En: 'I am looking for a product', suggestion3Ar: 'أريد أطوّر حاسبتي', suggestion3En: 'I want to upgrade my PC', botFontSize: 16, userFontSize: 16, suggestionFontSize: 15, inputFontSize: 16 };
  const chatSettings = { ...defaults, ...chat };
  if ($('clearCartBtn')) $('clearCartBtn').textContent = t('clearCart');
  if ($('clearCartTitle')) $('clearCartTitle').textContent = t('clearCartTitle');
  if ($('clearCartMessage')) $('clearCartMessage').textContent = t('clearCartMessage');
  if ($('cancelClearCartBtn')) $('cancelClearCartBtn').textContent = t('cancel');
  if ($('confirmClearCartBtn')) $('confirmClearCartBtn').textContent = t('clearCart');
  const welcome = language === 'en' ? chatSettings.welcomeMessageEn : chatSettings.welcomeMessageAr;
  if ($('chatWelcome')) $('chatWelcome').textContent = englishDigits(welcome || defaults.welcomeMessageAr);
  ['suggestion1', 'suggestion2', 'suggestion3'].forEach((key) => { const button = document.querySelector(`[data-chat-key="${key}"]`); const value = language === 'en' ? chatSettings[`${key}En`] : chatSettings[`${key}Ar`]; if (button && value) { button.textContent = englishDigits(value); button.dataset.chat = value; } });
  const clampFont = (value) => Math.min(22, Math.max(14, Number(value) || 16));
  document.documentElement.style.setProperty('--chat-bot-size', `${clampFont(chatSettings.botFontSize)}px`);
  document.documentElement.style.setProperty('--chat-user-size', `${clampFont(chatSettings.userFontSize)}px`);
  document.documentElement.style.setProperty('--chat-suggestion-size', `${clampFont(chatSettings.suggestionFontSize)}px`);
  document.documentElement.style.setProperty('--chat-input-size', `${clampFont(chatSettings.inputFontSize)}px`);

  // Hero CTA button
  if ($('heroBuilderBtn')) {
    $('heroBuilderBtn').replaceChildren(document.createTextNode(`${t('buildNow')} `));
    const icon = document.createElement('i');
    icon.className = 'fa-solid fa-arrow-left';
    $('heroBuilderBtn').append(icon);
  }
  if ($('heroKicker')) $('heroKicker').textContent = language === 'en' ? 'Spider Electronics in Najaf' : 'سبايدر للإلكترونيات في النجف';
  if ($('heroSubtitle')) $('heroSubtitle').textContent = language === 'en' ? 'Original devices .. Higher performance .. Better experience | Official Website' : 'أجهزة أصلية .. أداء أعلى .. تجربة أفضل | الموقع الرسمي';
  if ($('upgradePromoTitle')) $('upgradePromoTitle').textContent = t('upgrade');
  if ($('upgradePromoDescription')) $('upgradePromoDescription').textContent = language === 'en' ? 'Choose the right parts to improve your computer performance.' : 'اختَر القطع المناسبة لتطوير أداء جهازك';

  const instagram = safeUrl(settings.instagramUrl || 'https://www.instagram.com/spider_najaf?stkn=MTM2ZXZpZXlxb2kzcg==') || 'https://www.instagram.com/spider_najaf?stkn=MTM2ZXZpZXlxb2kzcg==';
  const whatsapp = normalizeWhatsApp(settings.storeWhatsApp || settings.whatsappNumber || settings.whatsapp || settings.storePhone || '9647805700503');
  const map = safeUrl(settings.googleMapsUrl || settings.mapUrl || 'https://maps.app.goo.gl/J53JRrLtw2JK27My6?g_st=ic') || 'https://maps.app.goo.gl/J53JRrLtw2JK27My6?g_st=ic';

  [['instagramLink', instagram], ['footerWhatsapp', whatsapp ? `https://wa.me/${whatsapp}` : ''], ['mapLink', map]].forEach(([id, url]) => {
    const el = $(id); if (!el) return;
    if (url) { el.href = url; el.classList.remove('hidden'); }
    else { el.classList.add('hidden'); }
  });

  if (settings.chatbotEnabled === false) { $('chatbotFab')?.classList.add('hidden'); }
  else { $('chatbotFab')?.classList.remove('hidden'); }
}

function categoryProductCount(categoryId) {
  return state.products.filter((product) => productCategoryMatch(product, categoryId)).length;
}

function topLevelCategoryId(categoryId) {
  const category = state.categories.find((item) => item.id === categoryId);
  return categoryParentId(category) || category?.id || '';
}

function renderCatalogBreadcrumb() {
  const root = $('catalogBreadcrumb');
  if (!root) return;
  const selected = state.categories.find((category) => category.id === state.filters.category);
  const parentId = selected ? (categoryParentId(selected) || selected.id) : '';
  const parent = state.categories.find((category) => category.id === parentId);
  const crumbs = [
    `<button type="button" data-catalog-root>${language === 'en' ? 'All categories' : 'جميع الأقسام'}</button>`,
    parent ? `<button type="button" data-catalog-category="${esc(parent.id)}">${esc(categoryLabel(parent))}</button>` : '',
    selected && categoryParentId(selected) ? `<span aria-current="page">${esc(categoryLabel(selected))}</span>` : ''
  ].filter(Boolean);
  root.innerHTML = crumbs.join('<i class="fa-solid fa-chevron-left" aria-hidden="true"></i>');
  root.classList.toggle('hidden', !selected);
  root.querySelector('[data-catalog-root]')?.addEventListener('click', () => {
    state.filters = { ...state.filters, category: '', brands: [] };
    state.categoryPanelId = '';
    syncFiltersToUrl();
    renderCategories();
    renderProducts();
  });
  root.querySelectorAll('[data-catalog-category]').forEach((button) => button.addEventListener('click', () => selectCatalogCategory(button.dataset.catalogCategory, { openPanel: true })));
}

function renderSubcategoryPanel() {
  const panel = $('subcategoryPanel');
  if (!panel) return;
  const parentId = state.categoryPanelId || topLevelCategoryId(state.filters.category);
  const parent = state.categories.find((category) => category.id === parentId);
  const children = parent ? categoryChildren(parent.id) : [];
  if (!parent || !children.length) {
    panel.classList.add('hidden');
    panel.innerHTML = '';
    return;
  }
  panel.classList.remove('hidden');
  panel.innerHTML = `<div class="subcategory-panel-head"><div><span>ضمن قسم</span><h3 id="subcategoryPanelTitle">${esc(categoryLabel(parent))}</h3></div><button type="button" class="text-btn" data-close-subcategories>${language === 'en' ? 'Close' : 'إغلاق'}</button></div><div class="subcategory-grid">${children.map((child) => `<button class="subcategory-card ${state.filters.category === child.id ? 'is-active' : ''}" type="button" data-subcategory-id="${esc(child.id)}"><span>${esc(categoryLabel(child))}</span><small>${categoryProductCount(child.id)} ${language === 'en' ? 'products' : 'منتج'}</small><i class="fa-solid fa-arrow-left" aria-hidden="true"></i></button>`).join('')}</div>`;
  panel.querySelector('[data-close-subcategories]')?.addEventListener('click', () => {
    state.categoryPanelId = '';
    renderSubcategoryPanel();
  });
  panel.querySelectorAll('[data-subcategory-id]').forEach((button) => button.addEventListener('click', () => selectCatalogCategory(button.dataset.subcategoryId)));
}

function selectedBrandsValidForCategory(categoryId, brands) {
  const available = canonicalBrandRecords(state.products.filter((product) => productCategoryMatch(product, categoryId))).map((brand) => brand.key);
  return brands.filter((brand) => available.includes(normalizeBrandKey(brand)));
}

function selectCatalogCategory(categoryId, { openPanel = false } = {}) {
  const category = state.categories.find((item) => item.id === categoryId);
  if (!category) return;
  const children = categoryChildren(category.id);
  const selectedCategory = children.length ? category.id : categoryId;
  state.filters = {
    ...state.filters,
    category: selectedCategory,
    brands: selectedBrandsValidForCategory(selectedCategory, state.filters.brands)
  };
  state.categoryPanelId = children.length || openPanel ? category.id : categoryParentId(category);
  state.showAllBrands = false;
  syncFiltersToUrl();
  renderCategories();
  renderProducts();
  requestAnimationFrame(() => document.querySelector('#productsSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
}

// ===== Categories — progressive card navigation =====
function renderCategories() {
  if (!$('categoriesRow')) return;
  if (state.categoryLoad === 'loading') {
    $('categoriesRow').innerHTML = `<div class="loading-state">${language === 'en' ? 'Loading categories...' : 'جاري تحميل الأقسام...'}</div>`;
    return;
  }
  if (state.categoryLoad === 'error') {
    $('categoriesRow').innerHTML = `<div class="loading-state">${language === 'en' ? 'Categories could not be loaded.' : 'تعذر تحميل الأقسام حالياً.'}</div>`;
    return;
  }
  const categories = orderedCategories().filter((cat) => categoryIsTopLevel(cat));
  const row = $('categoriesRow');

  // Always show categories (no toggle)
  row.classList.remove('is-collapsed');
  state.showCategories = true;

  if (!categories.length) {
    row.innerHTML = `<div class="loading-state">${t('noSections')}</div>`;
    return;
  }


  row.innerHTML = categories.map((cat) => {
    const isPreserved = isPreservedStudioCategory(cat);
    const imgSrc = resolveCategoryImage(cat, 'home');
    const fallback = categoryFallback(cat, 'home', 'png');
    const webpSrc = resolveCategoryWebp(cat, 'home');
    const imgHtml = webpSrc
      ? `<picture class="cat-picture"><source type="image/webp" srcset="${esc(webpSrc)}"><img src="${esc(imgSrc)}" alt="${esc(categoryLabel(cat))}" loading="lazy" decoding="async" onerror="this.onerror=null;this.src='${esc(fallback)}'"></picture>`
      : `<img src="${esc(imgSrc)}" alt="${esc(categoryLabel(cat))}" loading="lazy" decoding="async" onerror="this.onerror=null;this.src='${esc(fallback)}'">`;
    const isActive = state.filters.category === cat.id || state.categoryPanelId === cat.id;
    const styleClass = isPreserved ? 'is-preserved-category' : 'is-flat-icon-category';
    return `<button class="category-card cat-circle-item ${styleClass} ${isActive ? 'is-active active' : ''}" type="button" data-category-id="${esc(cat.id)}" aria-pressed="${isActive ? 'true' : 'false'}">
      <span class="category-card-icon cat-circle">${imgHtml}</span>
      <span class="category-card-copy cat-copy">
        <strong class="cat-name">${esc(categoryLabel(cat))}</strong>
        <small class="cat-count">${categoryProductCount(cat.id)} ${language === 'en' ? 'products' : 'منتج'}</small>
      </span>
    </button>`;
  }).join('');

  row.querySelectorAll('[data-category-id]').forEach((btn) =>
    btn.addEventListener('click', () => selectCatalogCategory(btn.dataset.categoryId))
  );
  renderCatalogBreadcrumb();
  renderSubcategoryPanel();

  const sidebar = $('sidebarNav');
  if (!sidebar) return;
  const sidebarItems = sidebarCategories();
  sidebar.innerHTML = sidebarItems.map((cat) => {
    const imgHtml = sidebarCategoryIcon(cat);
    const children = cat.children || [];
    const childMarkup = children.length ? `<ul class="sidebar-sub" data-subcategory-of="${esc(cat.id)}">${children.map((child) => {
      const childImgHtml = sidebarCategoryIcon(child);
      return `<li><button type="button" data-category-id="${esc(child.id)}"><span>${childImgHtml} ${esc(categoryLabel(child))}</span></button></li>`;
    }).join('')}</ul>` : '';
    return `<li>
      <button type="button" data-category-id="${esc(cat.id)}" ${children.length ? 'aria-expanded="false"' : ''}>
        <span>${imgHtml} ${esc(categoryLabel(cat))}</span>${children.length ? '<i class="fa-solid fa-chevron-down chevron" aria-hidden="true"></i>' : ''}
      </button>${childMarkup}
    </li>`;
  }).join('');

  sidebar.querySelectorAll(':scope > li > button[data-category-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sub = btn.parentElement.querySelector(':scope > .sidebar-sub');
      if (sub) {
        const expanded = btn.getAttribute('aria-expanded') === 'true';
        btn.setAttribute('aria-expanded', String(!expanded));
        sub.classList.toggle('open', !expanded);
      } else {
        selectCatalogCategory(btn.dataset.categoryId);
        closeSidebar();
      }
    });
  });
  sidebar.querySelectorAll('.sidebar-sub [data-category-id]').forEach((btn) => btn.addEventListener('click', () => {
    selectCatalogCategory(btn.dataset.categoryId);
    closeSidebar();
  }));
}

// ===== Products =====
function availabilityMarkup(p) {
  const [label, tone] = stockLabel(p);
  return `<span class="stock ${tone}">${label}</span>`;
}

function productCard(p, ctx) {
  const [label] = stockLabel(p);
  const fav = state.favorites.includes(p.id);
  return `<article class="product-card ${!isAvailable(p) ? 'is-out' : ''}">
      <button class="heart-btn ${fav ? 'active' : ''}" type="button" data-favorite="${esc(p.id)}" aria-label="${fav ? t('remove') : t('favorites')} ">
      <i class="fa-${fav ? 'solid' : 'regular'} fa-heart"></i>
    </button>
    <div class="product-image" data-details="${esc(p.id)}">
      <img src="${esc(imageFor(p))}" alt="${esc(productName(p) || 'منتج إلكتروني - سبايدر للإلكترونيات')}" loading="lazy" decoding="async">
    </div>
    <div class="product-body">
      <span class="product-brand">${esc(p.brand || 'سبايدر')}</span>
      <div class="product-title" data-details="${esc(p.id)}">${esc(productName(p))}</div>
      ${p.model || p.subcategory ? `<div class="product-model">${esc(p.model || p.subcategory || '')}</div>` : ''}
      <div class="product-stock-wrap">${availabilityMarkup(p)}</div>
      <div class="price-row">
        <strong class="product-price">${p.builderOnly === true ? builderOnlyLabelMarkup() : productPriceMarkup(p)}</strong>
        ${!p.builderOnly && p.originalPrice ? `<span class="old-price">${formatPrice(p.originalPrice)}</span>` : ''}
      </div>
      <div class="product-actions">
        ${canPurchaseProduct(p) && !p.builderOnly
          ? `<button class="btn product-add-btn" type="button" data-add="${esc(p.id)}"><span class="cart-icon" aria-hidden="true"></span> ${t('addToCart')}</button>`
          : `<button class="btn stock-btn" type="button" data-alert="${esc(p.id)}"><i class="fa-regular fa-bell"></i> ${t('notify')}</button>`
        }
        <button class="btn btn-outline" type="button" data-details="${esc(p.id)}">${t('details')}</button>
          ${ctx === 'upgrade' && isAvailable(p) ? `<button class="btn btn-outline" type="button" data-upgrade-select="${esc(p.id)}"><i class="fa-solid fa-check"></i> ${language === 'en' ? 'Choose' : 'اختيار'}</button>` : ''}
      </div>
    </div>
  </article>`;
}

function bindProductActions(root = document) {
  root.querySelectorAll('[data-add]').forEach((b) => b.addEventListener('click', () => addToCart(b.dataset.add)));
  root.querySelectorAll('[data-details]').forEach((b) => b.addEventListener('click', () => openProductDetails(b.dataset.details)));
  root.querySelectorAll('[data-favorite]').forEach((b) => b.addEventListener('click', () => toggleFavorite(b.dataset.favorite)));
  root.querySelectorAll('[data-alert]').forEach((b) => b.addEventListener('click', () => openAvailability(b.dataset.alert)));
}

// A vertical mobile swipe can synthesize a click after pointerup. Track only
// touch pointers and suppress that synthetic click after the movement crosses
// a small threshold; native scrolling remains untouched.
let touchGesture = null;
document.addEventListener('pointerdown', (event) => {
  if (event.pointerType !== 'touch') return;
  touchGesture = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, moved: false };
}, true);
document.addEventListener('pointermove', (event) => {
  if (!touchGesture || event.pointerId !== touchGesture.pointerId) return;
  if (Math.hypot(event.clientX - touchGesture.startX, event.clientY - touchGesture.startY) >= 8) touchGesture.moved = true;
}, true);
document.addEventListener('pointerup', (event) => {
  if (!touchGesture || event.pointerId !== touchGesture.pointerId) return;
  if (touchGesture.moved) {
    document.documentElement.dataset.suppressTouchClickUntil = String(Date.now() + 350);
  }
  touchGesture = null;
}, true);
document.addEventListener('pointercancel', () => { touchGesture = null; }, true);
document.addEventListener('click', (event) => {
  const until = Number(document.documentElement.dataset.suppressTouchClickUntil || 0);
  if (until && Date.now() < until) {
    event.stopImmediatePropagation();
    delete document.documentElement.dataset.suppressTouchClickUntil;
  }
}, true);

function renderProducts() {
  if (!$('productsGrid')) return;
  const grid = $('productsGrid');
  if (state.catalogLoad === 'loading') {
    grid.setAttribute('aria-busy', 'true');
    grid.innerHTML = '<div class="product-skeleton" aria-hidden="true"></div>'.repeat(4);
    return;
  }
  if (state.catalogLoad === 'error') {
    grid.setAttribute('aria-busy', 'false');
    grid.innerHTML = `<div class="empty-state catalog-error-state"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><strong>${language === 'en' ? 'The catalog could not be loaded.' : 'تعذر جلب المنتجات من الخادم.'}</strong><button class="btn btn-outline" type="button" data-retry-catalog>${language === 'en' ? 'Try again' : 'إعادة المحاولة'}</button></div>`;
    grid.querySelector('[data-retry-catalog]')?.addEventListener('click', loadPublicCatalog);
    return;
  }
  const filtered = filteredProducts();
  grid.classList.toggle('is-list', state.catalogView === 'list');
  grid.setAttribute('aria-busy', 'false');
  grid.innerHTML = filtered.length
    ? filtered.map(productCard).join('')
    : `<div class="empty-state"><i class="fa-solid fa-box-open" aria-hidden="true"></i><strong>${state.filters.category || state.filters.brands?.length || state.filters.search || state.filters.minPrice !== null || state.filters.maxPrice !== null ? (language === 'en' ? 'No products match these filters.' : 'لا توجد منتجات تطابق الفلاتر الحالية.') : (language === 'en' ? 'No products are available in this category.' : 'لا توجد منتجات متاحة في هذا القسم.')}</strong><button class="btn btn-outline" type="button" data-clear-catalog-filters>${language === 'en' ? 'Clear filters' : 'مسح الفلاتر'}</button></div>`;
  grid.querySelector('[data-clear-catalog-filters]')?.addEventListener('click', () => { clearFilters(); syncFiltersToUrl(); });
  bindProductActions(grid);
  renderActiveCatalogFilters();
  $('productsSectionTitle').textContent = state.filters.category || state.filters.brands?.length || state.filters.search || state.filters.minPrice !== null || state.filters.maxPrice !== null ? t('productResults') : t('latestProducts');
  renderCatalogFilters();
}

function activeCatalogFilterChips() {
  const chips = [];
  if (state.filters.category) chips.push({ key: 'category', value: state.filters.category, label: categoryName(state.filters.category) });
  state.filters.brands.forEach((brand) => chips.push({ key: 'brand', value: brand, label: brand }));
  CATALOG_FACETS.forEach((facet) => state.filters[facet.key]?.forEach((value) => chips.push({ key: facet.key, value, label: catalogFacetLabel(facet, value) })));
  if (state.filters.inStockOnly) chips.push({ key: 'stock', label: language === 'en' ? 'In stock only' : 'في المخزون فقط' });
  if (state.filters.minPrice !== null) chips.push({ key: 'min', label: `${language === 'en' ? 'From' : 'من'} ${formatPrice(state.filters.minPrice)}` });
  if (state.filters.maxPrice !== null) chips.push({ key: 'max', label: `${language === 'en' ? 'To' : 'إلى'} ${formatPrice(state.filters.maxPrice)}` });
  if (state.filters.search) chips.push({ key: 'search', label: `${t('searchFilter')}: ${state.filters.search}` });
  return chips;
}

function removeCatalogFilter({ key, value }) {
  if (key === 'category') { state.filters.category = ''; state.categoryPanelId = ''; }
  if (key === 'brand') state.filters.brands = state.filters.brands.filter((brand) => !brandMatches(brand, value));
  const facet = CATALOG_FACETS.find((item) => item.key === key);
  if (facet) state.filters[facet.key] = state.filters[facet.key].filter((item) => catalogFacetValueKey(item) !== catalogFacetValueKey(value));
  if (key === 'stock') state.filters.inStockOnly = false;
  if (key === 'min') state.filters.minPrice = null;
  if (key === 'max') state.filters.maxPrice = null;
  if (key === 'search') { state.filters.search = ''; if ($('searchInput')) $('searchInput').value = ''; }
  syncFiltersToUrl();
  renderCategories();
  renderProducts();
}

function renderActiveCatalogFilters() {
  const root = $('activeFilter');
  if (!root) return;
  const chips = activeCatalogFilterChips();
  const count = $('catalogFilterCount');
  const desktopCount = $('catalogFilterActiveCount');
  if (count) {
    count.textContent = String(chips.length);
    count.hidden = chips.length === 0;
  }
  if (desktopCount) {
    desktopCount.textContent = String(chips.length);
    desktopCount.hidden = chips.length === 0;
  }
  root.classList.toggle('hidden', !chips.length);
  root.innerHTML = chips.length ? `<div class="active-filter-chips">${chips.map((chip) => `<button class="active-filter-chip" type="button" data-remove-filter="${esc(chip.key)}" data-filter-value="${esc(chip.value || '')}">${esc(chip.label)} <i class="fa-solid fa-xmark" aria-hidden="true"></i><span class="sr-only">${language === 'en' ? 'Remove' : 'إزالة'}</span></button>`).join('')}</div><button class="clear-all-filters" type="button" data-clear-all-filters>${language === 'en' ? 'Clear all filters' : 'مسح جميع الفلاتر'}</button>` : '';
  root.querySelectorAll('[data-remove-filter]').forEach((button) => button.addEventListener('click', () => removeCatalogFilter({ key: button.dataset.removeFilter, value: button.dataset.filterValue })));
  root.querySelector('[data-clear-all-filters]')?.addEventListener('click', () => { clearFilters(); syncFiltersToUrl(); });
}

function renderCatalogFilters() {
  const root = $('catalogBrandFilters'); if (!root) return;
  const candidates = state.products.filter((p) => productCategoryMatch(p, state.filters.category) && (!state.filters.search || productText(p).includes(state.filters.search.toLowerCase())));
  const allBrands = canonicalBrandRecords(candidates);
  const search = state.brandSearch.trim().toLowerCase();
  const matchedBrands = allBrands.filter((brand) => !search || brand.name.toLowerCase().includes(search));
  const visibleBrands = state.showAllBrands || search ? matchedBrands : matchedBrands.slice(0, 8);
  root.innerHTML = visibleBrands.map((brand) => {
    const selected = state.filters.brands.some((value) => brandMatches(value, brand.key));
    return `<label class="catalog-check-option"><input type="checkbox" data-catalog-brand="${esc(brand.name)}" ${selected ? 'checked' : ''}><span class="catalog-checkmark" aria-hidden="true"><i class="fa-solid fa-check"></i></span><span class="catalog-check-label">${esc(brand.name)}</span><small>(${brand.count})</small></label>`;
  }).join('') || `<span class="no-brand-match">${language === 'en' ? 'No matching brands.' : 'لا توجد علامات مطابقة.'}</span>`;
  $('catalogSort').value = state.filters.sort || 'newest';
  if ($('catalogStockOnly')) $('catalogStockOnly').checked = state.filters.inStockOnly === true;
  if ($('catalogMinPrice') && document.activeElement !== $('catalogMinPrice')) {
    $('catalogMinPrice').value = state.filters.minPrice !== null ? String(state.filters.minPrice) : '';
  }
  if ($('catalogMaxPrice') && document.activeElement !== $('catalogMaxPrice')) {
    $('catalogMaxPrice').value = state.filters.maxPrice !== null ? String(state.filters.maxPrice) : '';
  }
  if ($('catalogBrandSearch')) $('catalogBrandSearch').value = state.brandSearch;
  $('catalogResultCount').textContent = `${filteredProducts().length} ${language === 'en' ? 'products' : 'منتجاً'}`;
  renderCatalogCategoryFilters(candidates);
  CATALOG_FACETS.forEach((facet) => renderCatalogFacetFilters(facet, candidates));
  syncCatalogPriceRange();
  $('catalogViewGrid')?.classList.toggle('is-active', state.catalogView === 'grid');
  $('catalogViewList')?.classList.toggle('is-active', state.catalogView === 'list');
  $('catalogViewGrid')?.setAttribute('aria-pressed', String(state.catalogView === 'grid'));
  $('catalogViewList')?.setAttribute('aria-pressed', String(state.catalogView === 'list'));
  const showMore = $('showMoreBrands');
  if (showMore) {
    const canExpand = !search && matchedBrands.length > 8;
    showMore.classList.toggle('hidden', !canExpand);
    showMore.setAttribute('aria-expanded', String(state.showAllBrands));
    showMore.textContent = state.showAllBrands ? (language === 'en' ? 'Show less' : 'عرض أقل') : (language === 'en' ? 'Show more' : 'عرض المزيد');
  }
  root.querySelectorAll('[data-catalog-brand]').forEach((checkbox) => checkbox.addEventListener('change', () => {
    const brand = checkbox.dataset.catalogBrand;
    state.filters.brands = state.filters.brands.some((selected) => brandMatches(selected, brand)) ? state.filters.brands.filter((selected) => !brandMatches(selected, brand)) : [...state.filters.brands, brand];
    syncFiltersToUrl();
    renderProducts();
  }));
}
function renderCatalogCategoryFilters(candidates) {
  const root = $('catalogCategoryFilters');
  if (!root) return;
  const options = orderedCategories().map((category) => ({ category, count: candidates.filter((product) => productCategoryMatch(product, category.id)).length })).filter((item) => item.count > 0);
  $('catalogCategorySection')?.toggleAttribute('hidden', options.length === 0);
  root.innerHTML = options.map(({ category, count }) => `<label class="catalog-check-option"><input type="radio" name="catalog-category" data-catalog-category="${esc(category.id)}" ${state.filters.category === category.id ? 'checked' : ''}><span class="catalog-checkmark" aria-hidden="true"><i class="fa-solid fa-check"></i></span><span class="catalog-check-label">${esc(categoryLabel(category))}</span><small>(${count})</small></label>`).join('');
  root.querySelectorAll('[data-catalog-category]').forEach((input) => input.addEventListener('change', () => selectCatalogCategory(input.dataset.catalogCategory)));
}
function renderCatalogFacetFilters(facet, candidates) {
  const root = $(facet.root);
  if (!root) return;
  const options = new Map();
  candidates.forEach((product) => catalogFacetValues(product, facet).forEach((value) => {
    const key = value.key;
    const record = options.get(key) || { value: value.key, label: value.label, count: 0 };
    record.count += 1;
    options.set(key, record);
  }));
  const entries = [...options.values()].sort((a, b) => a.label.localeCompare(b.label, language));
  $(facet.section)?.toggleAttribute('hidden', entries.length === 0);
  root.innerHTML = entries.map(({ value, label, count }) => {
    const selected = state.filters[facet.key]?.some((item) => catalogFacetValueKey(item) === catalogFacetValueKey(value));
    return `<label class="catalog-check-option"><input type="checkbox" data-catalog-facet="${esc(facet.key)}" value="${esc(value)}" ${selected ? 'checked' : ''}><span class="catalog-checkmark" aria-hidden="true"><i class="fa-solid fa-check"></i></span><span class="catalog-check-label">${esc(label)}</span><small>(${count})</small></label>`;
  }).join('');
  root.querySelectorAll('[data-catalog-facet]').forEach((checkbox) => checkbox.addEventListener('change', () => {
    const values = state.filters[facet.key] || [];
    const value = checkbox.value;
    state.filters[facet.key] = checkbox.checked ? [...values, value] : values.filter((item) => catalogFacetValueKey(item) !== catalogFacetValueKey(value));
    syncFiltersToUrl();
    renderProducts();
  }));
}
function catalogPriceBounds() {
  const values = state.products.map((product) => {
    const info = priceInfo(product);
    return info.purchasable && Number.isFinite(info.price) && info.price > 0 ? info.price : null;
  }).filter((value) => value !== null);
  if (!values.length) return { min: 0, max: 1 };
  const min = Math.min(...values);
  const max = Math.max(...values);
  return { min, max: max > min ? max : min + 1 };
}
function formatCatalogInputPrice(value) { return Number(value || 0).toLocaleString('en-IQ'); }
function updateCatalogRangeTrack(bounds, minValue, maxValue) {
  const minLabel = $('catalogMinRangeLabel'), maxLabel = $('catalogMaxRangeLabel');
  if (minLabel) minLabel.textContent = formatCatalogInputPrice(minValue);
  if (maxLabel) maxLabel.textContent = formatCatalogInputPrice(maxValue);
  const track = $('catalogRangeSlider');
  if (track) {
    const span = Math.max(1, bounds.max - bounds.min);
    track.style.setProperty('--range-start', `${((Number(minValue) - bounds.min) / span) * 100}%`);
    track.style.setProperty('--range-end', `${((Number(maxValue) - bounds.min) / span) * 100}%`);
  }
}
function syncCatalogPriceRange() {
  const minRange = $('catalogMinRange'), maxRange = $('catalogMaxRange');
  if (!minRange || !maxRange) return;
  const bounds = catalogPriceBounds();
  const selectedMin = state.filters.minPrice === null ? bounds.min : Math.min(bounds.max, Math.max(bounds.min, Number(state.filters.minPrice)));
  const selectedMax = state.filters.maxPrice === null ? bounds.max : Math.min(bounds.max, Math.max(bounds.min, Number(state.filters.maxPrice)));
  minRange.min = String(bounds.min); maxRange.min = String(bounds.min); minRange.max = String(bounds.max); maxRange.max = String(bounds.max);
  minRange.step = '1'; maxRange.step = '1';
  minRange.value = String(Math.min(selectedMin, selectedMax)); maxRange.value = String(Math.max(selectedMin, selectedMax));
  updateCatalogRangeTrack(bounds, minRange.value, maxRange.value);
}
function previewCatalogPriceRange() {
  const minRange = $('catalogMinRange'), maxRange = $('catalogMaxRange');
  if (!minRange || !maxRange) return;
  if (Number(minRange.value) > Number(maxRange.value)) {
    if (document.activeElement === minRange) maxRange.value = minRange.value;
    else minRange.value = maxRange.value;
  }
  updateCatalogRangeTrack(catalogPriceBounds(), minRange.value, maxRange.value);
}
function syncFiltersToUrl({ push = true } = {}) {
  const p = new URLSearchParams();
  const f = state.filters;
  if (f.category) p.set('category', f.category);
  if (f.brands?.length) p.set('brand', f.brands.join(','));
  CATALOG_FACETS.forEach((facet) => {
    if (f[facet.key]?.length) {
      const singular = facet.param.endsWith('s') ? facet.param.slice(0, -1) : facet.param;
      p.set(singular, f[facet.key].join(','));
    }
  });
  if (f.search) p.set('q', f.search);
  if (f.minPrice !== null) p.set('minPrice', String(f.minPrice));
  if (f.maxPrice !== null) p.set('maxPrice', String(f.maxPrice));
  if (f.sort && f.sort !== '' && f.sort !== 'newest') p.set('sort', f.sort);
  if (f.inStockOnly) p.set('stock', '1');
  const nextQuery = p.toString();
  const nextUrl = `${location.pathname}${nextQuery ? `?${nextQuery}` : ''}`;
  const currentUrl = `${location.pathname}${location.search}`;
  if (push && nextUrl !== currentUrl) {
    history.pushState(null, '', nextUrl);
  } else if (!push && nextUrl !== currentUrl) {
    history.replaceState(null, '', nextUrl);
  }
  syncSeoMetadata();
}

function catalogPriceValidationMessage(validation) {
  if (validation.error === 'range') return language === 'en' ? 'The minimum price cannot exceed the maximum price.' : 'لا يمكن أن يكون السعر الأدنى أكبر من السعر الأعلى.';
  if (validation.error === 'invalid') return language === 'en' ? 'Enter a valid non-negative price.' : 'أدخل سعراً صحيحاً غير سالب.';
  return '';
}

function setCatalogPriceValidation(validation) {
  const message = catalogPriceValidationMessage(validation);
  const error = $('catalogPriceError');
  if (error) {
    error.textContent = message;
    error.hidden = !message;
  }
  const minError = $('catalogMinPriceError');
  if (minError) {
    minError.textContent = validation.minInvalid ? (language === 'en' ? 'Invalid price' : 'أدخل سعراً صحيحاً') : '';
    minError.hidden = !validation.minInvalid;
  }
  const maxError = $('catalogMaxPriceError');
  if (maxError) {
    maxError.textContent = validation.maxInvalid ? (language === 'en' ? 'Invalid price' : 'أدخل سعراً صحيحاً') : '';
    maxError.hidden = !validation.maxInvalid;
  }
  $('catalogMinPrice')?.setAttribute('aria-invalid', String(validation.minInvalid || validation.error === 'range'));
  $('catalogMaxPrice')?.setAttribute('aria-invalid', String(validation.maxInvalid || validation.error === 'range'));
}

let catalogPriceDebounceTimer = null;
function commitCatalogPriceFilters({ push = false } = {}) {
  const validation = validateOptionalPriceRange($('catalogMinPrice')?.value, $('catalogMaxPrice')?.value);
  setCatalogPriceValidation(validation);
  // Preserve the last valid result set until the price range is valid again.
  if (!validation.valid) return;
  state.filters.minPrice = validation.min;
  state.filters.maxPrice = validation.max;
  syncFiltersToUrl({ push });
  renderProducts();
  syncCatalogPriceRange();
}

function onCatalogPriceInput() {
  clearTimeout(catalogPriceDebounceTimer);
  const validation = validateOptionalPriceRange($('catalogMinPrice')?.value, $('catalogMaxPrice')?.value);
  setCatalogPriceValidation(validation);
  catalogPriceDebounceTimer = setTimeout(() => {
    commitCatalogPriceFilters({ push: false });
  }, 250);
}

function onCatalogPriceChange() {
  clearTimeout(catalogPriceDebounceTimer);
  commitCatalogPriceFilters({ push: true });
}

function commitCatalogRangeFilters() {
  const minRange = $('catalogMinRange'), maxRange = $('catalogMaxRange');
  if (!minRange || !maxRange) return;
  const bounds = catalogPriceBounds();
  const min = Number(minRange.value), max = Number(maxRange.value);
  $('catalogMinPrice').value = min > bounds.min ? String(min) : '';
  $('catalogMaxPrice').value = max < bounds.max ? String(max) : '';
  commitCatalogPriceFilters({ push: true });
}

let isCatalogFiltersOpen = false;

function toggleCatalogFilters(forceState) {
  isCatalogFiltersOpen = forceState !== undefined ? Boolean(forceState) : !isCatalogFiltersOpen;
  const isOpen = isCatalogFiltersOpen;
  
  const toggleBtn = $('openCatalogFilters');
  const btnArrow = $('openCatalogFiltersArrow');
  const headerArrow = $('catalogFilterArrow');
  const header = $('catalogFiltersHeader');
  const layout = document.querySelector('.catalog-layout');
  const form = $('catalogFilters');
  const body = $('catalogFiltersBody');
  const scrim = $('catalogFilterScrim');

  if (toggleBtn) {
    toggleBtn.setAttribute('aria-expanded', String(isOpen));
    toggleBtn.classList.toggle('is-active', isOpen);
  }
  if (btnArrow) {
    btnArrow.className = `fa-solid ${isOpen ? 'fa-chevron-up' : 'fa-chevron-down'} filter-btn-arrow`;
  }
  if (headerArrow) {
    headerArrow.className = `fa-solid ${isOpen ? 'fa-chevron-up' : 'fa-chevron-down'} filter-toggle-arrow`;
  }
  if (header) {
    header.setAttribute('aria-expanded', String(isOpen));
  }
  if (body) {
    body.hidden = !isOpen;
  }

  if (window.innerWidth <= 760) {
    document.body.classList.toggle('catalog-filters-open', isOpen);
    if (scrim) scrim.hidden = !isOpen;
    if (isOpen) {
      setScrollLock(true);
    } else {
      setScrollLock(false);
      document.body.classList.remove('overlay-open');
      document.body.style.top = '';
      document.body.style.position = '';
      document.body.style.overflow = '';
    }
  } else {
    if (layout) layout.classList.toggle('filters-expanded', isOpen);
    if (form) form.classList.toggle('is-expanded', isOpen);
    document.body.classList.remove('catalog-filters-open');
    document.body.classList.remove('overlay-open');
    if (scrim) scrim.hidden = true;
  }
}

function setCatalogFiltersOpen(open) {
  toggleCatalogFilters(Boolean(open));
}

function toggleDesktopCatalogFilter(forceState) {
  toggleCatalogFilters(forceState);
}

function restoreFiltersFromUrl() {
  const query = new URLSearchParams(location.search);
  const minRaw = query.get('minPrice') ?? query.get('min');
  const maxRaw = query.get('maxPrice') ?? query.get('max');
  const range = validateOptionalPriceRange(minRaw, maxRaw);

  const rawBrand = query.get('brand') || query.get('brands') || '';
  const brands = rawBrand ? rawBrand.split(',').map((brand) => brand.trim()).filter(Boolean) : [];

  const facetEntries = CATALOG_FACETS.map((facet) => {
    const singular = facet.param.endsWith('s') ? facet.param.slice(0, -1) : facet.param;
    const rawVal = query.get(facet.param) || query.get(singular) || '';
    const vals = rawVal ? rawVal.split(',').map((value) => value.trim()).filter(Boolean) : [];
    return [facet.key, vals];
  });

  const rawSearch = query.get('search') ?? query.get('q') ?? '';
  const rawStock = query.get('stock') ?? query.get('inStock');
  const inStockOnly = rawStock === '1' || rawStock === 'true';
  const sortParam = query.get('sort');
  const sort = ['newest', 'oldest', 'price-asc', 'price-desc'].includes(sortParam) ? sortParam : 'newest';

  const productParam = query.get('product') || query.get('id');
  if (productParam) {
    state.pendingProductId = productParam;
  }

  state.filters = {
    ...state.filters,
    category: String(query.get('category') || '').trim(),
    brands,
    ...Object.fromEntries(facetEntries),
    search: String(rawSearch).trim(),
    minPrice: range.valid ? range.min : null,
    maxPrice: range.valid ? range.max : null,
    sort,
    inStockOnly
  };
  if ($('searchInput')) $('searchInput').value = state.filters.search;
  if ($('catalogSort')) $('catalogSort').value = state.filters.sort;
  if ($('catalogStockOnly')) $('catalogStockOnly').checked = state.filters.inStockOnly;
  syncSeoMetadata();
}

function filterProductsByCategory(categoryId) {
  if (categoryId) return selectCatalogCategory(categoryId);
  state.filters = { ...state.filters, category: '', brands: [] };
  state.categoryPanelId = '';
  if ($('searchInput')) $('searchInput').value = '';
  syncFiltersToUrl();
  renderCategories();
  renderProducts();
  closeSidebar();
  requestAnimationFrame(() => document.querySelector('#productsSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
}
window.filterProductsByCategory = filterProductsByCategory;

function clearFilters({ syncUrl = true, push = true } = {}) {
  state.filters = emptyCatalogFilters();
  state.categoryPanelId = '';
  state.brandSearch = '';
  state.showAllBrands = false;
  if ($('searchInput')) $('searchInput').value = '';
  if ($('catalogMinPrice')) $('catalogMinPrice').value = '';
  if ($('catalogMaxPrice')) $('catalogMaxPrice').value = '';
  if ($('catalogSort')) $('catalogSort').value = 'newest';
  if ($('catalogStockOnly')) $('catalogStockOnly').checked = false;
  document.querySelectorAll('.brand-item').forEach((b) => b.classList.remove('active'));
  $('clearBrandBtn')?.classList.add('hidden');
  setCatalogPriceValidation({ valid: true, error: '', minInvalid: false, maxInvalid: false });
  if (syncUrl) syncFiltersToUrl({ push });
  renderBrands();
  renderCategories();
  renderProducts();
  renderCatalogFilters();
}

// ===== Brands =====
const STATIC_BRAND_LOGOS = {
  amd: 'images/brands/amd.svg',
  intel: 'images/brands/intel.svg',
  msi: 'images/brands/msi.svg',
  asus: 'images/brands/asus.svg',
  gigabyte: 'images/brands/gigabyte.svg',
  'tp-link': 'images/brands/tp-link.svg',
  corsair: 'images/brands/corsair.svg',
  dahua: 'images/brands/dahua.svg',
  lexar: 'images/brands/lexar.svg',
  pny: 'images/brands/pny.svg'
};
function brandLogoKey(value) {
  return normalizeBrandKey(value);
}
function brandLogoFor(brand) {
  const configured = state.brandLogos?.[brandLogoKey(brand)];
  if (configured && (safeUrl(configured) || String(configured).startsWith('images/'))) return configured;
  return STATIC_BRAND_LOGOS[brandLogoKey(brand)] || '';
}
function brandLogoMarkup(logo, fallback) {
  if (!logo) return `<span class="brand-logo-fallback" aria-hidden="true">${esc(fallback)}</span>`;
  return `<img class="brand-logo" src="${esc(logo)}" alt="شعار العلامة" loading="lazy" data-fallback="${esc(fallback)}" onerror="this.onerror=null;const f=document.createElement('span');f.className='brand-logo-fallback';f.setAttribute('aria-hidden','true');f.textContent=this.dataset.fallback||'';this.replaceWith(f)">`;
}
function renderBrands() {
  if (!$('brandsGrid')) return;
  const brands = canonicalBrandRecords(state.products);
  $('brandsGrid').classList.toggle('is-collapsed', !state.showBrands);
  $('toggleBrandsBtn').setAttribute('aria-expanded', String(state.showBrands));
  $('toggleBrandsBtn').innerHTML = `${state.showBrands ? t('hideBrands') : t('showBrands')} <i class="fa-solid ${state.showBrands ? 'fa-chevron-up' : 'fa-chevron-down'}"></i>`;
  $('brandsGrid').innerHTML = brands.length
    ? brands.map((record) => {
        const brand = record.name;
        const prod = state.products.find((p) => brandMatches(p.brand, record.key));
        const fallback = brand.trim().split(/\s+/).map((part) => part[0]).join('').slice(0, 3).toUpperCase();
        const logo = brandLogoFor(brand) || prod?.brandLogo || prod?.logo;
        return `<button type="button" class="brand-item ${state.filters.brands?.some((value) => brandMatches(value, record.key)) ? 'active' : ''}" data-brand="${esc(brand)}" aria-label="${esc(`عرض منتجات ${brand}`)}">${brandLogoMarkup(logo, fallback || brand.slice(0, 3).toUpperCase())}<span class="brand-name">${esc(brand)}</span></button>`;
      }).join('')
    : `<div class="empty-state">${t('noBrands')}</div>`;
  $('brandsGrid').querySelectorAll('[data-brand]').forEach((b) => b.addEventListener('click', () => {
    state.filters = { ...state.filters, category: '', brands: [b.dataset.brand], search: '' };
    $('searchInput').value = '';
    $('clearBrandBtn').classList.remove('hidden');
    renderBrands();
    renderProducts();
    document.querySelector('#productsSection').scrollIntoView({ behavior: 'smooth' });
  }));
}

// ===== Sidebar All Products =====
function renderSidebarAll() {
  $('sidebarAllProducts').addEventListener('click', () => {
    clearFilters();
    closeSidebar();
    document.querySelector('#productsSection').scrollIntoView({ behavior: 'smooth' });
  });
}

// ===== Search Suggestions =====
function renderSuggestions(query) {
  const val = query.trim().toLowerCase();
  const box = $('searchSuggestions');
  if (!val) { box.classList.add('hidden'); return; }
  const matches = state.products.filter((p) => productText(p).includes(val)).slice(0, 5);
  box.innerHTML = matches.length
    ? matches.map((p) => `<button class="suggestion" type="button" data-suggestion="${esc(p.id)}"><img src="${esc(imageFor(p))}" alt=""><div><strong>${esc(productName(p))}</strong><small>${esc(p.brand || '')} · ${stockLabel(p)[0]}</small></div><b>${p.builderOnly === true ? builderOnlyLabelMarkup() : productPriceMarkup(p)}</b></button>`).join('')
    : `<div class="suggestion"><div><strong>${t('noResults')}</strong><small>${t('tryAnother')}</small></div></div>`;
  box.classList.remove('hidden');
  box.querySelectorAll('[data-suggestion]').forEach((b) => b.addEventListener('click', () => {
    box.classList.add('hidden');
    openProductDetails(b.dataset.suggestion);
  }));
}

// ===== COMPARE =====
function populateCompareFilters() {
  if (!$('compareCategorySelect')) return;
  $('compareCategorySelect').innerHTML = `<option value="">${t('allCategories')}</option>` +
    orderedCategories().map((c) => `<option value="${esc(c.id)}">${esc(categoryLabel(c))}</option>`).join('');
  const brands = canonicalBrandRecords(state.products);
  $('compareBrandSelect').innerHTML = `<option value="">${t('allBrands')}</option>` +
    brands.map((b) => `<option value="${esc(b.name)}">${esc(b.name)}</option>`).join('');
  if ($('comparePickerCategory')) $('comparePickerCategory').innerHTML = $('compareCategorySelect').innerHTML;
  if ($('comparePickerBrand')) $('comparePickerBrand').innerHTML = $('compareBrandSelect').innerHTML;
  populateCompareProducts();
}

function comparePool() {
  return state.products.filter((p) =>
    productCategoryMatch(p, $('compareCategorySelect').value) &&
    brandMatches(p.brand, $('compareBrandSelect').value)
  );
}

function populateCompareProducts() {
  if (!$('compareProd1Select')) return;
  const pool = comparePool();
  ['compareProd1Select', 'compareProd2Select'].forEach((id, idx) => {
    const sel = $(id);
    const curr = state.compare[idx];
    sel.innerHTML = `<option value="">${t('chooseProductNumber')} ${idx + 1}</option>` +
      pool.map((p) => `<option value="${esc(p.id)}">${esc(productName(p))}</option>`).join('');
    if (pool.some((p) => p.id === curr)) sel.value = curr;
  });
  updateCompareView();
}

function comparePickerPool() {
  const search = String($('comparePickerSearch')?.value || '').trim().toLowerCase();
  const category = $('comparePickerCategory')?.value || $('compareCategorySelect')?.value || '';
  const brand = $('comparePickerBrand')?.value || $('compareBrandSelect')?.value || '';
  return state.products.filter((p) => productCategoryMatch(p, category) &&
    brandMatches(p.brand, brand) && (!search || productText(p).includes(search)));
}

function openComparePicker(slot) {
  if (!$('comparePickerModal')) return;
  state.comparePickerSlot = Number(slot);
  if ($('comparePickerCategory')) $('comparePickerCategory').value = $('compareCategorySelect')?.value || '';
  if ($('comparePickerBrand')) $('comparePickerBrand').value = $('compareBrandSelect')?.value || '';
  renderComparePickerGrid();
  modal('comparePickerModal', true);
}

function renderComparePickerGrid() {
  const grid = $('comparePickerGrid');
  if (!grid) return;
  const otherId = state.compare[Number(state.comparePickerSlot) === 0 ? 1 : 0];
  const pool = comparePickerPool();
  grid.innerHTML = pool.length ? pool.map((p) => {
    const disabled = p.id === otherId;
    const [availability, tone] = stockLabel(p);
    return `<button class="compare-picker-option${disabled ? ' is-disabled' : ''}" type="button" data-compare-pick="${esc(p.id)}" ${disabled ? 'disabled' : ''}>
      <img src="${esc(imageFor(p))}" alt="${esc(productName(p))}" onerror="this.src='images/default-product.svg?v=2'">
      <strong>${esc(productName(p))}</strong>
      <span>${esc(p.brand || t('unknown'))}${p.model ? ` · ${esc(p.model)}` : ''}</span>
      <b>${p.builderOnly === true ? builderOnlyLabelMarkup() : productPriceMarkup(p)}</b>
      <small class="stock ${tone}">${esc(availability)}</small>
    </button>`;
  }).join('') : `<div class="empty-state">${t('noProducts')}</div>`;
  grid.querySelectorAll('[data-compare-pick]').forEach((button) => button.addEventListener('click', () => {
    const slot = Number(state.comparePickerSlot);
    const id = button.dataset.comparePick;
    state.compare[slot] = id;
    if ($('compareProd1Select')) $('compareProd1Select').value = slot === 0 ? id : state.compare[0];
    if ($('compareProd2Select')) $('compareProd2Select').value = slot === 1 ? id : state.compare[1];
    updateCompareView();
    modal('comparePickerModal', false);
  }));
}

function previewCompare(id, previewId) {
  const p = state.products.find((item) => item.id === id);
  const el = $(previewId);
  if (!el) return;
  if (p) {
    el.className = 'compare-picker-card';
    el.removeAttribute('aria-label');
    el.innerHTML = `
      <img src="${esc(imageFor(p))}" alt="${esc(productName(p))}">
      <div class="cpc-name">${esc(productName(p))}</div>
      <div class="cpc-model">${esc(p.brand || t('unknown'))}${p.model ? ` · ${esc(p.model)}` : ''}</div>
      <div class="cpc-price">${p.builderOnly === true ? builderOnlyLabelMarkup() : productPriceMarkup(p)}</div>
      <div class="cpc-stock ${stockLabel(p)[1]}">${esc(stockLabel(p)[0])}</div>
      <div class="cpc-actions">
        <button class="btn btn-outline" type="button" data-compare-change="${esc(previewId)}">${t('change')}</button>
        <button class="btn btn-outline" type="button" data-compare-clear="${esc(previewId)}">${t('remove')}</button>
      </div>`;
    // Change button shows the select
    el.querySelector('[data-compare-change]')?.addEventListener('click', () => openComparePicker(previewId === 'comparePreview1' ? 0 : 1));
    el.querySelector('[data-compare-clear]')?.addEventListener('click', () => {
      el.className = 'picker-empty';
      el.innerHTML = `<i class="fa-regular fa-image"></i><span>${t('chooseProduct')}</span>`;
      if (previewId === 'comparePreview1') { $('compareProd1Select').value = ''; state.compare[0] = ''; }
      else { $('compareProd2Select').value = ''; state.compare[1] = ''; }
      $('compareResults').classList.add('hidden');
    });
  } else {
    el.className = 'picker-empty';
    el.innerHTML = `<i class="fa-regular fa-image"></i><span>${t('chooseProduct')}</span>`;
    el.setAttribute('aria-label', t('chooseProduct'));
  }
}

function updateCompareView() {
  if (!$('compareProd1Select')) return;
  state.compare = [$('compareProd1Select').value, $('compareProd2Select').value];
  previewCompare(state.compare[0], 'comparePreview1');
  previewCompare(state.compare[1], 'comparePreview2');

  const [first, second] = state.compare.map((id) => state.products.find((p) => p.id === id));
  if (!first || !second || first.id === second.id) {
    $('compareResults').classList.add('hidden');
    return;
  }
  if (categoryIdFor(first) !== categoryIdFor(second)) {
    $('compareResults').innerHTML = `<div class="empty-state">${t('comparisonSameCategory')}</div>`;
    $('compareResults').classList.remove('hidden');
    return;
  }

  const firstSpecs = specificationEntries(first);
  const secondSpecs = specificationEntries(second);
  const keys = [...new Set([...firstSpecs.map((item) => item.keyAr || item.keyEn), ...secondSpecs.map((item) => item.keyAr || item.keyEn)])];
  const rows = keys.length
    ? keys.map((key) => `<div class="spec-row">
        <span>${esc(localizedSpecification(firstSpecs.find((item) => (item.keyAr || item.keyEn) === key) || { value: '' }).value || t('notAvailable'))}</span>
        <span class="spec-key">${esc(localizedSpecification({ keyAr: key, keyEn: key }).key)}</span>
        <span>${esc(localizedSpecification(secondSpecs.find((item) => (item.keyAr || item.keyEn) === key) || { value: '' }).value || t('notAvailable'))}</span>
      </div>`).join('')
    : `<div class="empty-state">${t('noSpecs')}</div>`;

  $('compareResults').innerHTML = `
    <div class="compare-result-cards">
      <div class="compare-card">
        <img src="${esc(imageFor(first))}" alt="${esc(productName(first))}">
        <h3>${esc(productName(first))}</h3>
        <strong>${productPriceMarkup(first)}</strong>
        <div class="compare-result-actions">
          <button class="btn btn-primary" type="button" data-add="${esc(first.id)}">${t('addToCart')}</button>
          <button class="btn btn-outline" type="button" data-details="${esc(first.id)}">${t('details')}</button>
        </div>
      </div>
      <div class="compare-card">
        <img src="${esc(imageFor(second))}" alt="${esc(productName(second))}">
        <h3>${esc(productName(second))}</h3>
        <strong>${productPriceMarkup(second)}</strong>
        <div class="compare-result-actions">
          <button class="btn btn-primary" type="button" data-add="${esc(second.id)}">${t('addToCart')}</button>
          <button class="btn btn-outline" type="button" data-details="${esc(second.id)}">${t('details')}</button>
        </div>
      </div>
    </div>
    <div class="spec-table">
      <div class="spec-row">
        <span>${esc(first.brand || t('notAvailable'))}</span>
        <span class="spec-key">${esc(t('brand'))}</span>
        <span>${esc(second.brand || t('notAvailable'))}</span>
      </div>
      ${rows}
      <div class="spec-row">
        <span>${esc(first.warranty || t('notAvailable'))}</span>
        <span class="spec-key">${esc(language === 'en' ? 'Warranty' : 'الضمان')}</span>
        <span>${esc(second.warranty || t('notAvailable'))}</span>
      </div>
    </div>`;

  $('compareResults').classList.remove('hidden');
  bindProductActions($('compareResults'));
}

// ===== BUILDER — Card-based UI =====
const builderParts = [
  { id: 'cpu',         categoryId: 'cat-cpus',          label: 'المعالج CPU',       icon: 'fa-microchip' },
  { id: 'motherboard', categoryId: 'cat-motherboards',  label: 'اللوحة الأم',        icon: 'fa-border-all' },
  { id: 'ram',         categoryId: 'cat-ram',           label: 'الذاكرة RAM',        icon: 'fa-memory' },
  { id: 'storage',     categoryId: 'cat-storage',       label: 'التخزين',            icon: 'fa-hard-drive' },
  { id: 'gpu',         categoryId: 'cat-gpus',          label: 'كرت الشاشة GPU',     icon: 'fa-display' },
  { id: 'psu',         categoryId: 'cat-psu',           label: 'مزود الطاقة PSU',    icon: 'fa-plug' },
  { id: 'cooling',     categoryId: 'cat-cooling',       label: 'التبريد',            icon: 'fa-fan' },
  { id: 'case',        categoryId: 'cat-cases',         label: 'الصندوق Case',       icon: 'fa-box' },
  { id: 'monitors',    categoryId: 'cat-monitors',     label: 'الشاشات',            icon: 'fa-display' },
  { id: 'accessories', categoryId: 'cat-accessories',  label: 'ملحقات الكمبيوتر',  icon: 'fa-keyboard' }
];
const MULTI_BUILDER_PARTS = new Set(['ram', 'storage']);
function builderSelectionIds(partId) {
  const raw = state.builder?.[partId];
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.flatMap((item) => {
    if (item && typeof item === 'object') return Array(Math.max(1, Math.min(10, Number(item.qty) || 1))).fill(String(item.id || ''));
    return [String(item || '')];
  }).filter(Boolean);
  return [String(raw)];
}
function builderSelectionsForPart(partId) {
  return builderSelectionIds(partId).map((id) => state.products.find((product) => product.id === id)).filter(Boolean);
}
function invalidateBuilderPricing() { state.builderPriceVisible = false; }
function setBuilderSelection(partId, productId) {
  if (MULTI_BUILDER_PARTS.has(partId)) {
    const ids = builderSelectionIds(partId);
    if (ids.length < 10) ids.push(String(productId));
    state.builder[partId] = ids;
  } else state.builder[partId] = String(productId);
  invalidateBuilderPricing();
}
function removeBuilderSelection(partId, productId) {
  const ids = builderSelectionIds(partId).filter((id) => id !== String(productId));
  if (ids.length) state.builder[partId] = MULTI_BUILDER_PARTS.has(partId) ? ids : ids[0];
  else delete state.builder[partId];
  invalidateBuilderPricing();
}
const builderPartLabel = (part) => {
  const labels = language === 'en'
    ? { cpu: 'CPU', motherboard: 'Motherboard', ram: 'RAM', gpu: 'GPU', storage: 'Storage', psu: 'Power supply', case: 'Case', cooling: 'Cooling', monitors: 'Monitors', accessories: 'Computer accessories' }
    : { cpu: 'المعالج CPU', motherboard: 'اللوحة الأم', ram: 'الذاكرة RAM', gpu: 'كرت الشاشة GPU', storage: 'التخزين', psu: 'مزود الطاقة PSU', case: 'الصندوق Case', cooling: 'التبريد', monitors: 'الشاشات', accessories: 'ملحقات الكمبيوتر' };
  return labels[part?.id] || part?.label || (language === 'en' ? 'Part' : 'قطعة');
};

function productsForPart(part) {
  const configured = state.settings?.builderSections?.[part?.id]?.allowedProductIds;
  const allowed = Array.isArray(configured) ? configured.map(String).filter(Boolean) : [];
  return state.products.filter((p) => isAvailable(p) && categoryIdFor(p) === part.categoryId && (!allowed.length || allowed.includes(String(p.id))));
}

function builderPartForProduct(product) {
  const active = builderParts.find((part) => part.id === state.builderCatalog.part);
  if (active && productsForPart(active).some((item) => item.id === product.id)) return active;
  return builderParts.find((part) => productsForPart(part).some((item) => item.id === product.id));
}

function builderCatalogProducts() {
  const filter = state.builderCatalog;
  const part = builderParts.find((item) => item.id === filter.part);
  const pool = part ? productsForPart(part) : state.products.filter((product) => builderPartForProduct(product));
  return pool.filter((product) => productCategoryMatch(product, filter.category))
    .filter((product) => !filter.brand || String(product.brand || '').toLowerCase() === filter.brand.toLowerCase())
    .filter((product) => !filter.search || productText(product).includes(filter.search.toLowerCase()));
}

function renderBuilderCatalogFilters() {
  const category = $('builderCatalogCategory');
  const brand = $('builderCatalogBrand');
  if (!category || !brand) return;
  const currentCategory = state.builderCatalog.category;
  const currentBrand = state.builderCatalog.brand;
  category.innerHTML = `<option value="">${esc(t('allCategories'))}</option>` + orderedCategories().map((c) => `<option value="${esc(c.id)}">${esc(categoryLabel(c))}</option>`).join('');
  brand.innerHTML = `<option value="">${esc(t('allBrands'))}</option>` + canonicalBrandRecords(state.products.filter((p) => builderPartForProduct(p))).map((b) => `<option value="${esc(b.name)}">${esc(b.name)}</option>`).join('');
  category.value = currentCategory;
  brand.value = currentBrand;
}

function renderBuilderPartTabs() {
  const tabs = $('builderPartTabs');
  if (!tabs) return;
  tabs.innerHTML = `<button type="button" class="builder-part-tab ${!state.builderCatalog.part ? 'active' : ''}" data-builder-part-filter="">${t('allParts')}</button>` + builderParts.map((part) => `<button type="button" class="builder-part-tab ${state.builderCatalog.part === part.id ? 'active' : ''}" data-builder-part-filter="${part.id}"><i class="fa-solid ${part.icon}"></i>${esc(builderPartLabel(part))}</button>`).join('');
  tabs.querySelectorAll('[data-builder-part-filter]').forEach((button) => button.addEventListener('click', () => {
    state.builderCatalog.part = button.dataset.builderPartFilter;
    renderBuilderCatalog();
  }));
}

function renderBuilderCatalog() {
  const grid = $('builderCatalogGrid');
  if (!grid) return;
  renderBuilderCatalogFilters();
  renderBuilderPartTabs();
  const products = builderCatalogProducts();
  const title = $('builderCatalogTitle');
  if (title) title.textContent = state.builderCatalog.part ? builderPartLabel(builderParts.find((p) => p.id === state.builderCatalog.part)) : t('builderCatalogTitle');
  if ($('builderCatalogCount')) $('builderCatalogCount').textContent = `${englishDigits(products.length)} ${t('productCount')}`;
  grid.innerHTML = products.length ? products.map((product) => {
    const part = builderPartForProduct(product);
    const selected = part && builderSelectionIds(part.id).includes(product.id);
    const available = isAvailable(product);
    const specs = topSpecs(product);
    return `<article class="builder-product-card ${selected ? 'is-selected' : ''}">
      <div class="builder-product-image"><img src="${esc(imageFor(product))}" alt="${esc(productName(product))}" loading="lazy" onerror="this.onerror=null;this.src='images/default-product.svg?v=2'"></div>
      <div class="builder-product-body"><span class="product-brand">${esc(product.brand || t('unknown'))}</span><h3>${esc(productName(product))}</h3><span class="builder-product-model">${esc(product.model || product.subcategory || '')}</span>${specs.length ? `<div class="builder-card-specs">${specs.map((spec) => `<span>${esc(spec)}</span>`).join('')}</div>` : ''}<div class="builder-product-meta">${builderPriceMarkup(product)}${availabilityMarkup(product)}</div><button class="btn ${selected ? 'btn-outline' : 'btn-primary'} builder-select-product" type="button" data-builder-product="${esc(product.id)}" ${!available ? 'disabled' : ''}><i class="fa-solid ${selected ? 'fa-check' : 'fa-plus'}"></i> ${selected ? t('selectedForBuild') : t('chooseForBuild')}</button></div>
    </article>`;
  }).join('') : `<div class="empty-state builder-empty-state">${t('noPublished')}</div>`;
  grid.querySelectorAll('[data-builder-product]').forEach((button) => button.addEventListener('click', () => {
    const product = state.products.find((item) => item.id === button.dataset.builderProduct);
    const part = product && builderPartForProduct(product);
    if (!product || !part) return;
    setBuilderSelection(part.id, product.id);
    saveBuilder(); renderBuilder();
  }));
}

function openBuilderPicker(partId) {
  if (!$('builderPickerModal')) return;
  state.builderPickerPart = partId;
  const part = builderParts.find((item) => item.id === partId);
  if ($('builderPickerTitle')) $('builderPickerTitle').textContent = `${t('choosePart')} ${builderPartLabel(part)}`;
  if ($('builderPickerSearch')) $('builderPickerSearch').value = '';
  renderBuilderPickerGrid();
  modal('builderPickerModal', true);
}

function renderBuilderPickerGrid() {
  const grid = $('builderPickerGrid');
  if (!grid) return;
  const part = builderParts.find((item) => item.id === state.builderPickerPart);
  const query = String($('builderPickerSearch')?.value || '').trim().toLowerCase();
  const products = (part ? productsForPart(part) : []).filter((p) => !query || productText(p).includes(query));
  grid.innerHTML = products.length ? products.map((p) => { const selected = builderSelectionIds(part?.id).includes(p.id); return `<button class="compare-picker-option ${selected ? 'is-selected' : ''}" type="button" data-builder-pick="${esc(p.id)}"><img src="${esc(imageFor(p))}" alt="${esc(productName(p))}" onerror="this.src='images/default-product.svg?v=2'"><strong>${esc(productName(p))}</strong><span>${esc(p.brand || t('unknown'))}${p.model ? ` · ${esc(p.model)}` : ''}</span>${builderPriceMarkup(p)}<small class="stock ${stockLabel(p)[1]}">${selected && MULTI_BUILDER_PARTS.has(part?.id) ? (language === 'en' ? 'Selected — click to add another' : 'مختارة — اضغط لإضافة أخرى') : esc(stockLabel(p)[0])}</small></button>`; }).join('') : `<div class="empty-state">${t('noPublished')}</div>`;
  grid.querySelectorAll('[data-builder-pick]').forEach((button) => button.addEventListener('click', () => {
    const pickerPart = state.builderPickerPart;
    const pickerId = button.dataset.builderPick;
    setBuilderSelection(pickerPart, pickerId);
    saveBuilder(); renderBuilder(); modal('builderPickerModal', false);
  }));
}

// Get top 3 specs of a product for builder card display
function topSpecs(product) {
  return specificationEntries(product).slice(0, 3).map((item) => { const spec = localizedSpecification(item); return `${spec.key}: ${spec.value}`; });
}

function renderBuilder() {
  if (!$('builderPartsList')) return;
  const list = $('builderPartsList');
  const incompatibleChecks = builderCompatibilityReport(selectedBuilderProducts()).filter((check) => check.status === 'incompatible');
  list.innerHTML = builderParts.map((part, index) => {
    const selectedProducts = builderSelectionsForPart(part.id);
    const product = selectedProducts[0];
    const fallback = `assets/category-fallbacks/${part.id === 'case' ? 'computer' : part.id === 'psu' ? 'power' : part.id}.svg?v=2`;
    const label = builderPartLabel(part);
    const warning = incompatibleChecks.some((check) => check.parts.includes(part.id))
      ? `<p class="builder-compatibility-warning"><i class="fa-solid fa-triangle-exclamation"></i> ${language === 'en' ? 'This selected part is incompatible with another part.' : 'هذه القطعة غير متوافقة مع قطعة أخرى مختارة.'}</p>`
      : '';
    if (!product) return `<article class="builder-part-card is-empty" data-builder-part-card="${esc(part.id)}">
      <div class="builder-part-card-head"><div class="builder-part-heading"><span class="builder-part-icon"><i class="fa-solid ${part.icon}"></i></span><div><strong>${esc(label)}</strong><small>${language === 'en' ? 'Choose a published part' : 'اختر قطعة منشورة'}</small></div></div><b class="builder-part-number">${String(index + 1).padStart(2, '0')}</b></div>
      <button class="builder-empty-choose" type="button" data-builder-change="${esc(part.id)}"><img src="${fallback}" alt=""><span>${language === 'en' ? `Choose ${esc(label)}` : `اختر ${esc(label)}`}</span><i class="fa-solid fa-plus"></i></button>
    </article>`;
    if (MULTI_BUILDER_PARTS.has(part.id)) {
      const counts = selectedProducts.reduce((map, item) => map.set(item.id, (map.get(item.id) || 0) + 1), new Map());
      return `<article class="builder-part-card is-filled" data-builder-part-card="${esc(part.id)}">
        <div class="builder-part-card-head"><div class="builder-part-heading"><span class="builder-part-icon"><i class="fa-solid ${part.icon}"></i></span><div><strong>${esc(label)}</strong><small>${language === 'en' ? 'Multiple items allowed' : 'يمكن اختيار أكثر من قطعة'}</small></div></div><b class="builder-part-number">${String(index + 1).padStart(2, '0')}</b></div>
        <div class="builder-multi-selection">${[...counts.entries()].map(([productId, qty]) => { const item = state.products.find((entry) => entry.id === productId); return `<div class="builder-multi-row"><img src="${esc(imageFor(item))}" alt="${esc(productName(item))}"><div class="builder-part-product-copy"><strong>${esc(productName(item))}</strong><span>${esc(item.model || item.brand || '')}</span></div><span class="builder-qty-badge">×${qty}</span><button class="builder-remove" type="button" data-builder-remove-product="${esc(part.id)}" data-builder-product-id="${esc(productId)}" aria-label="${t('clear')}"><i class="fa-solid fa-xmark"></i></button></div>`; }).join('')}</div>
        ${warning}<div class="builder-part-actions"><button class="btn btn-primary" type="button" data-builder-change="${esc(part.id)}"><i class="fa-solid fa-plus"></i> ${language === 'en' ? 'Add item' : 'إضافة قطعة'}</button><button class="btn btn-outline" type="button" data-builder-remove="${esc(part.id)}"><i class="fa-solid fa-trash"></i> ${t('clear')}</button></div>
      </article>`;
    }
    return `<article class="builder-part-card is-filled" data-builder-part-card="${esc(part.id)}">
      <div class="builder-part-card-head"><div class="builder-part-heading"><span class="builder-part-icon"><i class="fa-solid ${part.icon}"></i></span><div><strong>${esc(label)}</strong><small>${language === 'en' ? 'Selected part' : 'القطعة المختارة'}</small></div></div><b class="builder-part-number">${String(index + 1).padStart(2, '0')}</b></div>
      <div class="builder-part-product"><img src="${esc(imageFor(product))}" alt="${esc(productName(product))}" onerror="this.onerror=null;this.src='images/default-product.svg?v=2'"><div class="builder-part-product-copy"><strong>${esc(productName(product))}</strong><span>${esc(product.model || product.brand || '')}</span>${topSpecs(product).length ? `<small>${esc(topSpecs(product).join(' · '))}</small>` : ''}</div>${builderPriceMarkup(product, 'part')}<button class="builder-remove" type="button" data-builder-remove="${esc(part.id)}" aria-label="${t('clear')}"><i class="fa-solid fa-xmark"></i></button></div>${warning}
      <div class="builder-part-actions"><button class="btn btn-primary builder-add-cart" type="button" data-builder-cart="${esc(part.id)}"><span class="cart-icon" aria-hidden="true"></span> ${language === 'en' ? 'Add to Cart' : 'إضافة للسلة'}</button><button class="btn btn-outline" type="button" data-builder-change="${esc(part.id)}"><i class="fa-solid fa-rotate"></i> ${t('change')}</button><button class="btn btn-outline" type="button" data-builder-remove="${esc(part.id)}"><i class="fa-solid fa-trash"></i> ${t('clear')}</button></div>
    </article>`;
  }).join('');

  // Delegate interactions from the stable list container so freshly rendered
  // cards always retain working تغيير/مسح and selection controls.
  list.onclick = (event) => {
    const remove = event.target.closest('[data-builder-remove]');
      const change = event.target.closest('[data-builder-change]');
      const cart = event.target.closest('[data-builder-cart]');
      const removeProduct = event.target.closest('[data-builder-remove-product]');
      if (removeProduct) { removeBuilderSelection(removeProduct.dataset.builderRemoveProduct, removeProduct.dataset.builderProductId); saveBuilder(); renderBuilder(); return; }
      const partId = remove?.dataset.builderRemove || change?.dataset.builderChange || cart?.dataset.builderCart;
      if (!partId) return;
      if (cart) { addToCart(state.builder[partId]); return; }
      if (change) { openBuilderPicker(partId); return; }
    delete state.builder[partId];
    invalidateBuilderPricing();
    saveBuilder();
    renderBuilder();
  };
  renderBuilderCatalog();
  updateBuilder();
}

const BUILDER_STORAGE_KEY = 'spider.builder.v1';
const UPGRADE_STORAGE_KEY = 'spider.upgrade.v1';
function readBuilder() {
  try { const saved = JSON.parse(localStorage.getItem(BUILDER_STORAGE_KEY) || '{}'); state.builder = saved && typeof saved === 'object' ? saved : {}; }
  catch { state.builder = {}; }
}
function saveBuilder() { localStorage.setItem(BUILDER_STORAGE_KEY, JSON.stringify(state.builder)); }
function readUpgrade() {
  try { const saved = JSON.parse(localStorage.getItem(UPGRADE_STORAGE_KEY) || '{}'); state.upgrade = saved && typeof saved === 'object' ? saved : {}; }
  catch { state.upgrade = {}; }
  try { const savedNew = JSON.parse(localStorage.getItem('spider.upgrade.isnew.v1') || '{}'); state.upgradeIsNew = savedNew && typeof savedNew === 'object' ? savedNew : {}; }
  catch { state.upgradeIsNew = {}; }
}
function saveUpgrade() { localStorage.setItem(UPGRADE_STORAGE_KEY, JSON.stringify(state.upgrade)); }
  localStorage.setItem('spider.upgrade.isnew.v1', JSON.stringify(state.upgradeIsNew));

function selectedBuilderProducts() {
  return builderParts.flatMap((part) => builderSelectionsForPart(part.id));
}

function specValue(p, names) {
  const item = specificationEntries(p).find((spec) => names.some((n) => `${spec.keyAr} ${spec.keyEn}`.toLowerCase().includes(n.toLowerCase())));
  return item ? (item.valueAr || item.valueEn) : '';
}

const normalizeCompatibilityToken = (value) => String(value || '').trim().replace(/[\s_-]+/g, '').toLowerCase();
const listCompatibilityValues = (value) => Array.isArray(value) ? value.filter(Boolean).map(String) : String(value || '').split(/[,،/|]/).map((item) => item.trim()).filter(Boolean);
function productCompatibility(product, field) {
  const compatibility = product?.compatibility && typeof product.compatibility === 'object' ? product.compatibility : {};
  const direct = product?.[field] ?? product?.specifications?.[field] ?? product?.specs?.[field];
  if (field === 'socket') return String(compatibility.socket ?? compatibility.cpuSocket ?? product?.socket ?? product?.cpuSocket ?? direct ?? specValue(product, ['socket', 'مقبس']) ?? '').trim();
  if (field === 'ramType') return String(compatibility.ramType ?? product?.ramType ?? product?.memoryType ?? direct ?? specValue(product, ['ram type', 'memory type', 'memory support', 'نوع الذاكرة', 'الذاكرة', 'ddr']) ?? '').trim();
  if (field === 'ramTypes') return listCompatibilityValues(compatibility.ramTypes ?? compatibility.supportedRamTypes ?? compatibility.supportedMemory ?? product?.ramTypes ?? product?.supportedRamTypes ?? product?.supportedMemory ?? product?.supportedRam ?? direct ?? specValue(product, ['ram types', 'supported ram', 'supported memory', 'memory support', 'memory type', 'نوع الذاكرة', 'الذاكرة', 'ddr']));
  return '';
}

function builderCompatibilityReport(selected = selectedBuilderProducts()) {
  const byCategory = (categoryId) => selected.find((product) => categoryIdFor(product) === categoryId);
  const allByCategory = (categoryId) => selected.filter((product) => categoryIdFor(product) === categoryId);
  const cpu = byCategory('cat-cpus');
  const motherboard = byCategory('cat-motherboards');
  const ramProducts = allByCategory('cat-ram');
  const checks = [];
  if (cpu && motherboard) {
    const cpuSocket = productCompatibility(cpu, 'socket');
    const motherboardSocket = productCompatibility(motherboard, 'socket');
    const status = cpuSocket && motherboardSocket
      ? normalizeCompatibilityToken(cpuSocket) === normalizeCompatibilityToken(motherboardSocket) ? 'compatible' : 'incompatible'
      : 'unknown';
    checks.push({ kind: 'cpu-motherboard', status, parts: ['cpu', 'motherboard'], cpuSocket, motherboardSocket });
  }
  if (motherboard && ramProducts.length) {
    const supported = productCompatibility(motherboard, 'ramTypes');
    ramProducts.forEach((ram, index) => {
      const ramType = productCompatibility(ram, 'ramType');
      const status = ramType && supported.length
        ? supported.some((item) => normalizeCompatibilityToken(item) === normalizeCompatibilityToken(ramType)) ? 'compatible' : 'incompatible'
        : 'unknown';
      checks.push({ kind: 'motherboard-ram', status, parts: ['motherboard', 'ram'], ramType, supported, ramIndex: index });
    });
  }
  return checks;
}

function compatibilityStatus(selected) {
  if (!selected.length) return [language === 'en' ? 'Choose parts to check compatibility.' : 'اختر القطع لفحص التوافق.', '', []];
  const checks = builderCompatibilityReport(selected);
  const incompatible = checks.filter((check) => check.status === 'incompatible');
  if (incompatible.length) {
    const messages = incompatible.map((check) => check.kind === 'cpu-motherboard'
      ? (language === 'en' ? `CPU socket ${check.cpuSocket} does not match motherboard socket ${check.motherboardSocket}.` : `مقبس المعالج ${check.cpuSocket} لا يطابق مقبس اللوحة ${check.motherboardSocket}.`)
      : (language === 'en' ? `The selected RAM is incompatible with the motherboard. The motherboard supports ${check.supported.join(', ')} while the selected RAM is ${check.ramType}.` : `الرام المختارة غير متوافقة مع اللوحة الأم. اللوحة تدعم ${check.supported.join(' أو ')} بينما الرام المختارة ${check.ramType}.`));
    return [messages.join(' '), 'bad', checks];
  }
  const unknown = checks.some((check) => check.status === 'unknown');
  if (unknown) return [language === 'en' ? 'Compatibility metadata is incomplete for one or more selected parts.' : 'معلومات التوافق غير متوفرة بالكامل لبعض القطع المختارة.', '', checks];
  if (checks.length) {
    const hasCpuCheck = checks.some((check) => check.kind === 'cpu-motherboard');
    const hasRamCheck = checks.some((check) => check.kind === 'motherboard-ram');
    const message = hasCpuCheck && hasRamCheck
      ? (language === 'en' ? 'The selected CPU, motherboard and RAM are compatible according to the published data.' : 'المعالج واللوحة والرام متوافقة حسب البيانات المنشورة.')
      : hasRamCheck
        ? (language === 'en' ? 'The selected motherboard and RAM are compatible according to the published data.' : 'اللوحة والرام متوافقتان حسب البيانات المنشورة.')
        : (language === 'en' ? 'The selected CPU and motherboard are compatible according to the published data.' : 'المعالج واللوحة متوافقان حسب البيانات المنشورة.');
    return [message, 'ok', checks];
  }
  return [language === 'en' ? 'Choose parts to check compatibility.' : 'اختر القطع لفحص التوافق.', '', checks];
}

function calculateBuilderTotals(selected) {
  const details = selected.map((product) => ({ ...builderPriceDetails(product), visible: priceInfo(product).visible }));
  const hasHiddenPrice = details.some((item) => !item.visible);
  const rawSubtotal = details.reduce((sum, item) => safeFloatingAdd(sum, item.visible ? item.basePrice : 0), 0);
  const subtotal = Math.max(0, Math.round(rawSubtotal));
  const builderSubtotal = subtotal;
  const invoice = state.settings?.buildGlobalDiscount || {};
  const tiers = Object.entries(invoice.invoiceTiers && typeof invoice.invoiceTiers === 'object' ? invoice.invoiceTiers : {})
    .map(([id, tier]) => ({ id, ...tier, min: Number(tier.min), max: tier.max === null || tier.max === '' || tier.max === undefined ? null : Number(tier.max), discount: Number(tier.discount) }))
    .filter((tier) => tier.enabled === true && Number.isFinite(tier.min) && Number.isFinite(tier.discount) && tier.min >= 0 && tier.discount >= 0 && (tier.max === null || Number.isFinite(tier.max)))
    .sort((a, b) => b.min - a.min || Number(a.order || 0) - Number(b.order || 0));
  const matchedTier = invoice.invoiceDiscountEnabled === true ? tiers.find((tier) => builderSubtotal >= tier.min && (tier.max === null || builderSubtotal <= tier.max)) || null : null;
  const invoiceDiscount = matchedTier ? Math.min(builderSubtotal, Math.round(matchedTier.discount)) : 0;
  const finalTotal = Math.max(0, Math.round(builderSubtotal - invoiceDiscount));
  return { subtotal, builderSubtotal, invoiceDiscount, invoiceDiscountTier: matchedTier?.id || null, discount: invoiceDiscount, finalTotal, hasHiddenPrice };
}

function updateBuilder() {
  if (!$('builderTotal')) return;
  const selected = selectedBuilderProducts();
  const totals = calculateBuilderTotals(selected);
  const total = totals.finalTotal;
  const visible = state.builderPriceVisible === true;
  $('builderTotal').textContent = visible ? (totals.hasHiddenPrice ? '' : formatPrice(total)) : '—';
  if ($('builderPriceCards')) $('builderPriceCards').hidden = !visible;
  if ($('builderSubtotal')) $('builderSubtotal').textContent = visible && !totals.hasHiddenPrice ? formatPrice(totals.subtotal) : (totals.hasHiddenPrice ? '' : '—');
  if ($('builderInvoiceDiscount')) $('builderInvoiceDiscount').textContent = formatPrice(totals.invoiceDiscount);
  if ($('builderInvoiceDiscountRow')) $('builderInvoiceDiscountRow').hidden = !visible || totals.invoiceDiscount <= 0;
  if ($('builderFinalTotal')) $('builderFinalTotal').textContent = visible && !totals.hasHiddenPrice ? formatPrice(totals.finalTotal) : (totals.hasHiddenPrice ? '' : '—');
  if ($('builderStatus')) $('builderStatus').textContent = `${englishDigits(selected.length)} ${t('selectedParts')}`;
  const [msg, tone] = compatibilityStatus(selected);
  if ($('compatibilityBox')) { $('compatibilityBox').className = `compatibility-box ${tone}`; $('compatibilityBox').innerHTML = `<i class="fa-solid ${tone === 'bad' ? 'fa-circle-xmark' : tone === 'ok' ? 'fa-circle-check' : 'fa-circle-info'}"></i><span>${esc(msg)}</span>`; }
  if ($('addBuilderToCartBtn')) $('addBuilderToCartBtn').disabled = !selected.length || tone === 'bad' || !visible;
  if ($('quoteBuilderBtn')) $('quoteBuilderBtn').disabled = !selected.length || tone === 'bad' || !visible;
}

function quoteLines(products) {
  return products.map((p) => `<div class="quote-line"><img src="${esc(imageFor(p))}" alt=""><div>${esc(productName(p))}<strong>${productPriceMarkup(p, builderProductPrice(p))}</strong></div></div>`).join('');
}

function openQuote(products = selectedBuilderProducts()) {
  if (!products.length) return;
  const totals = calculateBuilderTotals(products);
  const subtotalVal = totals.hasHiddenPrice ? '' : formatPrice(totals.subtotal);
  const totalVal = totals.hasHiddenPrice ? '' : formatPrice(totals.finalTotal);
  $('quoteSummary').innerHTML = `${quoteLines(products)}<div class="quote-total"><span>${language === 'en' ? 'Subtotal' : 'المجموع قبل الخصم'}</span><span>${subtotalVal}</span></div>${totals.invoiceDiscount > 0 && !totals.hasHiddenPrice ? `<div class="quote-total"><span>خصم فاتورة التجميعة</span><span>-${formatPrice(totals.invoiceDiscount)}</span></div>` : ''}<div class="quote-total"><span>${t('total')}</span><span>${totalVal}</span></div>`;
  $('quoteModal').dataset.text = products.map((p) => `${productName(p)}: ${priceInfo(p).visible ? formatPrice(builderProductPrice(p)) : ''}`).join('\n') + `\nالمجموع قبل الخصم: ${subtotalVal}${totals.invoiceDiscount > 0 && !totals.hasHiddenPrice ? `\nخصم فاتورة التجميعة: -${formatPrice(totals.invoiceDiscount)}` : ''}\n${t('total')}: ${totalVal}`;
  modal('quoteModal', true);
}

function clearBuilderSelections() {
  const selected = selectedBuilderProducts();
  if (selected.length > 1 && !window.confirm(language === 'en' ? 'Clear all selected build products?' : 'هل تريد مسح كل قطع التجميعة؟')) return;
  state.builder = {};
  invalidateBuilderPricing();
  saveBuilder();
  renderBuilder();
}

// ===== UPGRADE =====
const UPGRADE_FALLBACK_IMAGES = {
  cpu: 'assets/category-fallbacks/cpu.svg?v=2',
  motherboard: 'assets/category-fallbacks/motherboard.svg?v=2',
  ram: 'assets/category-fallbacks/ram.svg?v=2',
  gpu: 'assets/category-fallbacks/gpu.svg?v=2',
  storage: 'assets/category-fallbacks/storage.svg?v=2',
  case: 'assets/category-fallbacks/computer.svg?v=2',
  cooling: 'assets/category-fallbacks/cooling.svg?v=2',
  psu: 'assets/category-fallbacks/power.svg?v=2'
};

const upgradeFields = () => [
  { id: 'cpu', label: language === 'en' ? 'Current CPU' : 'المعالج الحالي', match: /cpu|cpus|معالج/i },
  { id: 'motherboard', label: language === 'en' ? 'Current motherboard' : 'اللوحة الأم الحالية', match: /motherboard|لوحة|مذربورد/i },
  { id: 'ram', label: language === 'en' ? 'Current RAM' : 'الرام الحالية', match: /ram|ذاكرة|رام/i },
  { id: 'gpu', label: language === 'en' ? 'Current GPU' : 'كرت الشاشة الحالي', match: /gpu|كرت|كروت/i },
  { id: 'storage', label: language === 'en' ? 'Current storage' : 'التخزين الحالي', match: /storage|هارد|ssd|hdd/i },
  { id: 'case', label: language === 'en' ? 'Current case' : 'الكيس الحالي', match: /case|صندوق/i },
  { id: 'cooling', label: language === 'en' ? 'Current cooling' : 'التبريد الحالي', match: /cooling|تبريد/i },
  { id: 'psu', label: language === 'en' ? 'Current power supply' : 'مزود الطاقة الحالي', match: /psu|power|طاقة|مجهز/i }
];

// Prefer the product-specific GitHub-hosted asset when the legacy Firebase
// record still points at a generic category image.
const upgradeImageFor = (product) => product?.id === 'seed-ram-1' ? 'images/products/ram-corsair-ddr5.svg?v=2' : imageFor(product);

function upgradeFallbackMarkup(field) {
  return `<div class="upgrade-preview-empty"><button type="button" data-upgrade-open="${field.id}" aria-label="${language === 'en' ? 'Choose' : 'اختيار'} ${esc(field.label)}"><img src="${UPGRADE_FALLBACK_IMAGES[field.id]}" alt="${esc(field.label)}"><strong>${esc(field.label)}</strong><span>${language === 'en' ? 'Choose a published part' : 'اضغط لاختيار قطعة منشورة'}</span></button></div>`;
}

function renderUpgrade() {
  if (!$('upgradeForm')) return;
  const fields = upgradeFields();
  $('upgradeForm').innerHTML = fields.map((field) => {
    return `<div class="upgrade-field"><label for="upgrade-${field.id}-picker">${esc(field.label)}</label><div class="upgrade-selection-preview" data-upgrade-preview="${field.id}">${upgradeFallbackMarkup(field)}</div></div>`;
  }).join('');
  renderUpgradeCatalogFilters();
  renderUpgradeSelectionPreviews();
  renderUpgradeResults();
}

function upgradeProductsFor(field) {
  return state.products.filter((p) => isAvailable(p) && field.match.test(`${categoryIdFor(p)} ${categoryName(categoryIdFor(p))} ${p.name || ''}`));
}

function openUpgradePicker(fieldId) {
  const field = upgradeFields().find((item) => item.id === fieldId);
  if (!$('upgradePickerModal') || !field) return;
  state.upgradePickerField = fieldId;
  if ($('upgradePickerTitle')) $('upgradePickerTitle').textContent = `${language === 'en' ? 'Choose' : 'اختيار'} ${field.label}`;
  if ($('upgradePickerSearch')) $('upgradePickerSearch').value = '';
  renderUpgradePickerGrid();
  modal('upgradePickerModal', true);
}

function renderUpgradePickerGrid() {
  const grid = $('upgradePickerGrid');
  const field = upgradeFields().find((item) => item.id === state.upgradePickerField);
  if (!grid || !field) return;
  const query = String($('upgradePickerSearch')?.value || '').trim().toLowerCase();
  const products = upgradeProductsFor(field).filter((p) => !query || productText(p).includes(query));
  grid.innerHTML = products.length ? products.map((p) => `<button class="compare-picker-option" type="button" data-upgrade-pick="${esc(p.id)}"><img src="${esc(upgradeImageFor(p))}" alt="${esc(productName(p))}" onerror="this.onerror=null;this.src='images/default-product.svg?v=2'"><strong>${esc(productName(p))}</strong><span>${esc(p.brand || t('unknown'))}${p.model ? ` · ${esc(p.model)}` : ''}</span><b>${p.builderOnly === true ? builderOnlyLabelMarkup() : productPriceMarkup(p)}</b><small class="stock ${stockLabel(p)[1]}">${esc(stockLabel(p)[0])}</small><span class="upgrade-picker-choice">${language === 'en' ? 'Choose' : 'اختيار'}</span></button>`).join('') : `<div class="empty-state">${language === 'en' ? 'No available published products are available in this category.' : 'لا توجد منتجات منشورة ومتاحة في هذه الفئة حالياً.'}</div>`;
  grid.querySelectorAll('[data-upgrade-pick]').forEach((button) => button.addEventListener('click', () => {
    state.upgrade[state.upgradePickerField] = button.dataset.upgradePick; state.upgradeIsNew[state.upgradePickerField] = false; saveUpgrade();
    renderUpgrade();
    modal('upgradePickerModal', false);
  }));
}

function renderUpgradeCatalogFilters() {
  const category = $('upgradeCatalogCategory');
  const brand = $('upgradeCatalogBrand');
  if (!category || !brand) return;
  category.innerHTML = `<option value="">${esc(t('allCategories'))}</option>` + orderedCategories().map((c) => `<option value="${esc(c.id)}">${esc(categoryLabel(c))}</option>`).join('');
  brand.innerHTML = `<option value="">${esc(t('allBrands'))}</option>` + canonicalBrandRecords(state.products).map((b) => `<option value="${esc(b.name)}">${esc(b.name)}</option>`).join('');
  category.value = state.upgradeCatalog.category;
  brand.value = state.upgradeCatalog.brand;
}

function renderUpgradeSelectionPreviews() {
  if (!$('upgradeForm')) return;
  $('upgradeForm').querySelectorAll('[data-upgrade-preview]').forEach((preview) => {
    const field = upgradeFields().find((item) => item.id === preview.dataset.upgradePreview) || { id: preview.dataset.upgradePreview, label: preview.dataset.upgradePreview };
    const product = state.products.find((p) => p.id === state.upgrade[field.id]);
    if (!product) {
      preview.innerHTML = upgradeFallbackMarkup(field);
      preview.querySelector('[data-upgrade-open]')?.addEventListener('click', () => openUpgradePicker(field.id));
      return;
    }
    const specs = topSpecs(product);
  preview.innerHTML = `<div class="upgrade-preview-card"><img src="${esc(upgradeImageFor(product))}" alt="${esc(productName(product))}" onerror="this.onerror=null;this.src='images/default-product.svg?v=2'"><div class="upgrade-preview-copy"><strong>${esc(productName(product))}</strong><span>${esc(product.brand || product.model || '')}</span>${specs.length ? `<small>${specs.map((spec) => esc(spec)).join(' · ')}</small>` : ''}</div><b>${productPriceMarkup(product)}</b><div class="upgrade-preview-actions">${state.upgradeIsNew[field.id] ? `<button class="btn btn-primary" type="button" data-upgrade-cart="${field.id}"><span class="cart-icon" aria-hidden="true"></span> ${language === 'en' ? 'Add to Cart' : 'إضافة للسلة'}</button>` : ''}<button class="btn btn-outline" type="button" data-upgrade-change="${field.id}">${t('change')}</button><button class="btn btn-outline" type="button" data-upgrade-clear="${field.id}">${t('clear')}</button></div></div>`;
    preview.querySelector('[data-upgrade-cart]')?.addEventListener('click', () => { addToCart(product.id); });
      preview.querySelector('[data-upgrade-change]')?.addEventListener('click', () => openUpgradePicker(field.id));
    preview.querySelector('[data-upgrade-clear]')?.addEventListener('click', () => { delete state.upgrade[field.id]; delete state.upgradeIsNew[field.id]; saveUpgrade(); renderUpgrade(); });
  });
}

function renderUpgradeResults() {
  if (!$('upgradeForm') || !$('upgradeResults')) return;
  const selected = upgradeFields().map((field) => state.products.find((p) => p.id === state.upgrade[field.id])).filter(Boolean);
  renderUpgradeSelectionPreviews();
  if (!selected.length) { $('upgradeResults').innerHTML = `<div class="empty-state">${t('chooseSpec')}</div>`; return; }
  const usedIds = new Set(selected.map((p) => p.id));
  const filter = state.upgradeCatalog;
  const recs = state.products.filter((p) => !usedIds.has(p.id) && isAvailable(p)).filter((p) => /gpu|gpus|كرت|ram|ذاكرة|storage|تخزين|ssd|hdd|cpu|cpus|معالج|motherboard|لوحة|power|طاقة|cooling|تبريد|case|صندوق/i.test(`${categoryIdFor(p)} ${categoryName(categoryIdFor(p))} ${p.name}`)).filter((p) => productCategoryMatch(p, filter.category)).filter((p) => !filter.brand || String(p.brand || '').toLowerCase() === filter.brand.toLowerCase()).filter((p) => !filter.search || productText(p).includes(filter.search.toLowerCase())).slice(0, 8);
  $('upgradeResults').innerHTML = `<p class="upgrade-note">${language === 'en' ? 'Suggestions use only published categories and specifications; compatibility is not guaranteed when device data is incomplete.' : 'الاقتراحات مبنية على القسم والمواصفات المتاحة فقط؛ لا ندّعي التوافق الكامل عند نقص بيانات جهازك.'}</p>${recs.length ? recs.map(p => productCard(p, 'upgrade')).join('') : `<div class="empty-state">${language === 'en' ? 'No matching published upgrade is available.' : 'لا توجد ترقية منشورة مطابقة حالياً.'}</div>`}`;
  bindProductActions($('upgradeResults'));
    $('upgradeResults').querySelectorAll('[data-upgrade-select]').forEach(btn => btn.addEventListener('click', () => {
      const pid = btn.dataset.upgradeSelect;
      const p = state.products.find(x => x.id === pid);
      if (!p) return;
      const field = upgradeFields().find(f => f.match.test(`${categoryIdFor(p)} ${categoryName(categoryIdFor(p))} ${p.name}`));
      if (field) {
        state.upgrade[field.id] = pid;
        state.upgradeIsNew[field.id] = true;
        saveUpgrade();
        renderUpgrade();
        showToast(language === 'en' ? 'Part selected for upgrade.' : 'تم اختيار القطعة للترقية.');
      }
    }));
}

// ===== CART =====
function readCart() {
  try {
    const saved = JSON.parse(localStorage.getItem(CART_STORAGE_KEY) || '[]');
    state.cart = Array.isArray(saved)
      ? saved.filter((i) => i?.id && Number(i.qty) > 0).map((i) => ({ id: String(i.id), qty: Math.min(100, Math.floor(Number(i.qty))), ...(i.builderSource ? { builderSource: true } : {}), ...(i.nameSnapshot ? { nameSnapshot: String(i.nameSnapshot).slice(0, 200) } : {}) }))
      : [];
  } catch { state.cart = []; }
}
function saveCart() {
  const safeCart = state.cart.map((item) => ({ id: String(item.id), qty: Math.max(1, Math.min(100, Number(item.qty) || 1)), ...(item.nameSnapshot ? { nameSnapshot: String(item.nameSnapshot).slice(0, 200) } : {}), ...(item.builderSource ? { builderSource: true } : {}) }));
  localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(safeCart));
}
function cartProduct(item) { return state.products.find((p) => p.id === item.id); }
const cartItemLabel = (item) => item?.nameSnapshot || CATALOG_TRANSLATIONS.products?.[String(item?.id || '')] || String(item?.id || '');

function _addItemToCartLogic(productId, source = 'store') {
  const product = state.products.find((p) => p.id === productId);
  if (!product) return false;
  if (product.builderOnly === true && source !== 'builder') { showToast(t('builderOnlyMessage')); return false; }
  const pricing = priceInfo(product);
  if (!isAvailable(product) || !pricing.purchasable) { openAvailability(productId); return false; }
  const item = state.cart.find((e) => e.id === productId);
  if (item) { item.qty = Math.min(100, item.qty + 1); item.builderSource = item.builderSource || source === 'builder'; }
  else state.cart.push({ id: productId, qty: 1, nameSnapshot: productName(product), ...(source === 'builder' ? { builderSource: true } : {}) });
  return true;
}

function addToCart(productId, source = 'store') {
  if (_addItemToCartLogic(productId, source)) {
    renderCart();
    openCart();
    showToast(t('added'));
  }
}
window.addToCart = addToCart;

function addMultipleToCart(productIds, successMsg, source = 'store') {
  if (!productIds || !productIds.length) return;
  let added = false;
  const addedIds = new Set();
  productIds.forEach((productId) => {
    if (addedIds.has(productId)) return; // prevent loop bug duplicate
    addedIds.add(productId);
    if (_addItemToCartLogic(productId, source)) added = true;
  });
  if (added) {
    renderCart();
    openCart();
    showToast(successMsg);
  }
}


function renderCart() {
  if (!$('cartItemsList')) return;
  saveCart();
  if (!state.productsLoaded) {
    $('cartItemsList').innerHTML = state.cart.length ? `<div class="empty-state">${language === 'en' ? 'Loading current product availability...' : 'جارٍ تحميل حالة المنتجات الحالية...'}</div>` : `<div class="empty-state">${t('emptyCart')}</div>`;
    $('cartTotalValue').textContent = formatPrice(0);
    $('checkoutBtn').disabled = true;
    if ($('clearCartBtn')) { $('clearCartBtn').disabled = !state.cart.length; $('clearCartBtn').classList.toggle('hidden', !state.cart.length); }
    return;
  }
  const count = state.cart.reduce((sum, i) => sum + i.qty, 0);
  $('cartBadge').textContent = count;
  $('floatingCartBadge').textContent = count;
  let total = 0;
  let hasUnpricedItems = false;
  const tier = normalizePricingTier(state.accountProfile);
  let hasUnavailableItems = false;
  const unavailableLabels = [];
  const rows = state.cart.map((item, idx) => {
    const p = cartProduct(item);
    if (!p) {
      hasUnavailableItems = true;
      const label = cartItemLabel(item);
      unavailableLabels.push(label);
      return `<div class="cart-item cart-item-unavailable"><div class="cart-item-unavailable-copy"><div class="cart-item-title">${esc(label)}</div><div class="cart-item-price">${language === 'en' ? 'No longer available' : 'لم يعد متوفراً حالياً'}</div><div class="cart-item-actions"><button class="remove-btn" type="button" data-remove="${idx}"><i class="fa-solid fa-trash"></i> ${language === 'en' ? 'Remove' : 'إزالة'}</button></div></div></div>`;
    }
    const appliedPrice = item.builderSource ? builderProductPrice(p) : productPrice(p);
    item.applied_price = appliedPrice;
    item.pricing_tier = tier;
    item.public_price_snapshot = validPrice(p.public_price ?? p.retail_price ?? p.price);
    item.special_price_snapshot = validPrice(state.privatePrices?.[p.id]?.special_price);
    item.wholesale_price_snapshot = validPrice(state.privatePrices?.[p.id]?.wholesale_price);
    const priceVisible = priceInfo(p).purchasable;
    if (priceVisible) total += appliedPrice * item.qty;
    else { hasUnpricedItems = true; hasUnavailableItems = true; unavailableLabels.push(productName(p)); }
    return `<div class="cart-item"><img src="${esc(imageFor(p))}" alt="${esc(productName(p))}"><div>
      <div class="cart-item-title">${esc(productName(p))}</div>
      <div class="cart-item-price">${priceVisible ? formatPrice(appliedPrice * item.qty) : unspecifiedPriceLabel()}</div>
      <div class="cart-item-actions">
        <button class="qty-btn" type="button" data-qty="${idx}:1">+</button>
        <span>${item.qty}</span>
        <button class="qty-btn" type="button" data-qty="${idx}:-1">−</button>
        <button class="remove-btn" type="button" data-remove="${idx}"><i class="fa-solid fa-trash"></i></button>
      </div></div></div>`;
  }).filter(Boolean);
  const unavailableWarning = hasUnavailableItems
    ? `<div class="cart-unavailable-warning" role="alert"><strong>${language === 'en' ? 'Some products are no longer available' : 'بعض المنتجات لم تعد متوفرة'}</strong><span>${language === 'en' ? `Remove: ${unavailableLabels.map(esc).join(', ')}` : `أزل المنتجات التالية قبل إتمام الطلب: ${unavailableLabels.map(esc).join('، ')}`}</span></div>`
    : '';
  $('cartItemsList').innerHTML = rows.length ? `${unavailableWarning}${rows.join('')}` : `<div class="empty-state">${t('emptyCart')}</div>`;
  $('cartTotalValue').textContent = hasUnpricedItems ? unspecifiedPriceLabel() : formatPrice(total);
  $('checkoutBtn').disabled = !rows.length || hasUnavailableItems;
  $('checkoutBtn').setAttribute('aria-disabled', String(!rows.length || hasUnavailableItems));
  $('checkoutBtn').title = hasUnavailableItems
    ? (language === 'en' ? 'Remove unavailable products before checkout' : 'أزل المنتجات غير المتوفرة قبل إتمام الطلب')
    : '';
  if ($('clearCartBtn')) { $('clearCartBtn').disabled = !state.cart.length; $('clearCartBtn').classList.toggle('hidden', !state.cart.length); }
  $('cartItemsList').querySelectorAll('[data-qty]').forEach((btn) => btn.addEventListener('click', () => {
    const [idx, delta] = btn.dataset.qty.split(':').map(Number);
    state.cart[idx].qty += delta;
    if (state.cart[idx].qty <= 0) state.cart.splice(idx, 1);
    renderCart();
  }));
  $('cartItemsList').querySelectorAll('[data-remove]').forEach((btn) => btn.addEventListener('click', () => {
    state.cart.splice(Number(btn.dataset.remove), 1);
    renderCart();
  }));
}

function openClearCartConfirm() { if (state.cart.length) { closeCart(); modal('clearCartModal', true); } }
function clearCart() { state.cart = []; saveCart(); renderCart(); modal('clearCartModal', false); }

function openCart() { const wasOpen = $('cartSidebar')?.classList.contains('open'); $('cartSidebar').classList.add('open'); $('cartOverlay').classList.add('open'); if (!wasOpen) setScrollLock(true); }
function closeCart() { const wasOpen = $('cartSidebar')?.classList.contains('open'); $('cartSidebar').classList.remove('open'); $('cartOverlay').classList.remove('open'); if (wasOpen) setScrollLock(false); }

// ===== Product Details Modal =====
let activeProductGalleryIndex = 0;
function setProductGalleryImage(index) {
  const gallery = document.querySelector('#productPageBody .product-gallery, #productDetailsBody .product-gallery');
  let images = [];
  try { images = gallery?.dataset.images ? JSON.parse(gallery.dataset.images) : []; } catch { images = []; }
  if (!images.length) return;
  activeProductGalleryIndex = (index + images.length) % images.length;
  const main = $('productMainImage');
  if (main) main.src = images[activeProductGalleryIndex];
  gallery.querySelectorAll('.product-thumbnail').forEach((thumb, thumbIndex) => thumb.classList.toggle('active', thumbIndex === activeProductGalleryIndex));
  const indicator = gallery.querySelector('.gallery-indicator');
  if (indicator) indicator.textContent = `${activeProductGalleryIndex + 1} / ${images.length}`;
}

// A dedicated full-page product view (#productPage) is used on the storefront
// (index.html). Pages without it (e.g. upgrade.html's part picker) keep the
// older productDetailsModal popup so that flow is untouched.
let productPageScrollRestore = 0;
function hasProductPageView() { return !!$('productPage') && !!$('homeSections'); }

function showProductPage() {
  const home = $('homeSections');
  const page = $('productPage');
  if (!home || !page) return;
  if (page.classList.contains('hidden')) productPageScrollRestore = window.scrollY;
  home.classList.add('hidden');
  page.classList.remove('hidden');
  window.scrollTo({ left: 0, top: 0, behavior: 'auto' });
}

function closeProductPage(options = {}) {
  const { updateHistory = true } = options;
  const home = $('homeSections');
  const page = $('productPage');
  if (!page || page.classList.contains('hidden')) return;
  page.classList.add('hidden');
  home?.classList.remove('hidden');
  delete document.documentElement.dataset.productLoad;
  activeProductDetailsId = null;
  state.pendingProductId = null;
  clearProductSchema();
  if (updateHistory) {
    const currentQuery = new URLSearchParams(location.search);
    if (currentQuery.has('product') || currentQuery.has('id')) {
      currentQuery.delete('product');
      currentQuery.delete('id');
      const qStr = currentQuery.toString();
      const nextUrl = `${location.pathname}${qStr ? `?${qStr}` : ''}${location.hash}`;
      history.pushState(null, '', nextUrl);
    }
  }
  syncSeoMetadata();
  const restoreY = productPageScrollRestore;
  requestAnimationFrame(() => window.scrollTo({ left: 0, top: restoreY, behavior: 'auto' }));
}
window.closeProductPage = closeProductPage;

function openProductDetails(id, options = {}) {
  const { pushHistory = true } = options;
  const p = state.products.find((item) => item.id === id);
  if (!p) {
    if (state.pendingProductId === id && state.productsLoaded) {
      state.pendingProductId = null;
      closeProductPage({ updateHistory: true });
    }
    return;
  }
  activeProductDetailsId = id;
  activeProductGalleryIndex = 0;
  const fullPage = hasProductPageView();

  const currentParams = new URLSearchParams(location.search);
  if (currentParams.get('product') !== id) {
    currentParams.set('product', id);
    const qStr = currentParams.toString();
    const nextUrl = `${location.pathname}?${qStr}${location.hash}`;
    if (fullPage && pushHistory) history.pushState(null, '', nextUrl);
    else history.replaceState(null, '', nextUrl);
  }

  updateProductSchema(p);
  syncSeoMetadata();

  const specs = specificationEntries(p);
  const bodyTarget = fullPage ? $('productPageBody') : $('productDetailsBody');
  if (!fullPage) $('modalProductTitle').textContent = englishDigits(productName(p));

  if (fullPage) {
    const breadcrumb = $('productPageBreadcrumb');
    if (breadcrumb) {
      const categoryName = p.category ? localizedAttribute(state.categories.find((c) => c.id === p.category)?.name) || '' : '';
      breadcrumb.innerHTML = `
        <a href="#top" data-product-page-home>${language === 'en' ? 'Home' : 'الرئيسية'}</a>
        <i class="fa-solid fa-chevron-left" aria-hidden="true"></i>
        ${categoryName ? `<span>${esc(categoryName)}</span><i class="fa-solid fa-chevron-left" aria-hidden="true"></i>` : ''}
        <span>${esc(englishDigits(productName(p)))}</span>`;
      breadcrumb.querySelector('[data-product-page-home]')?.addEventListener('click', (event) => { event.preventDefault(); closeProductPage(); });
    }
    const backLabel = $('productPageBackLabel');
    if (backLabel) backLabel.textContent = language === 'en' ? 'Back to products' : 'رجوع للمنتجات';
    document.title = `${englishDigits(productName(p))} | سبايدر للإلكترونيات`;
  }

    const productImages = (Array.isArray(p.images) ? p.images.filter(Boolean).slice(0, 5) : []).length
      ? p.images.filter(Boolean).slice(0, 5)
      : (p.image ? [p.image] : ['images/default-product.svg?v=2']);
    bodyTarget.innerHTML = `<div class="product-detail">
      <div class="product-gallery" data-images='${esc(JSON.stringify(productImages))}'>
        <div class="product-gallery-stage">
        <img src="${esc(productImages[0])}" alt="${esc(productName(p))}" id="productMainImage">
        ${productImages.length > 1 ? `<span class="gallery-indicator">1 / ${productImages.length}</span>` : ''}
        </div>
        ${productImages.length > 1 ? `
        <div class="product-thumbnails">
          ${productImages.map((img, i) => `<button type="button" class="product-thumbnail ${i===0?'active':''}" data-gallery-index="${i}" aria-label="${language === 'en' ? `Image ${i + 1}` : `الصورة ${i + 1}`} "><img src="${esc(img)}" alt=""></button>`).join('')}
        </div>
        ` : ''}
      </div>
      <div>
      <h3>${esc(productName(p))}</h3>
      <div class="detail-meta">${esc(p.brand || '')} ${p.model ? `· ${esc(p.model)}` : ''}</div>
      <div class="detail-price">${p.builderOnly === true ? builderOnlyLabelMarkup() : productPriceMarkup(p)}</div>
      ${availabilityMarkup(p)}
      <p class="detail-meta">${esc(localizedAttribute(p.description) || t('noDescription'))}</p>
      <div class="spec-list">${specs.length ? specs.map((item) => { const spec = localizedSpecification(item); return `<div><strong>${esc(spec.key)}</strong><span>${esc(spec.value)}</span></div>`; }).join('') : `<div>${language === 'en' ? 'No additional published specifications' : 'لا توجد مواصفات إضافية منشورة'}</div>`}</div>
      <div class="detail-actions">
        ${isAvailable(p) && !p.builderOnly
           ? `<button class="btn product-add-btn" type="button" data-detail-add="${esc(p.id)}"><span class="cart-icon" aria-hidden="true"></span>${t('addToCart')}</button>`
          : `<button class="btn stock-btn" type="button" data-alert="${esc(p.id)}">${t('notify')}</button>`}
        <button class="btn btn-outline" type="button" data-favorite="${esc(p.id)}">${state.favorites.includes(p.id) ? (language === 'en' ? 'Remove from favorites' : 'إزالة من المفضلة') : (language === 'en' ? 'Add to favorites' : 'أضف للمفضلة')}</button>
        <button class="btn btn-outline" type="button" data-share="${esc(p.id)}"><i class="fa-solid fa-share-nodes" aria-hidden="true"></i> ${language === 'en' ? 'Share' : 'مشاركة'}</button>
      </div>
    </div>
  </div>`;
  bodyTarget.querySelector('[data-detail-add]')?.addEventListener('click', () => { addToCart(id); if (!fullPage) modal('productDetailsModal', false); });
  bodyTarget.querySelector('[data-alert]')?.addEventListener('click', () => openAvailability(id));
  bodyTarget.querySelector('[data-favorite]')?.addEventListener('click', () => { toggleFavorite(id); openProductDetails(id, { pushHistory: false }); });
  bodyTarget.querySelector('[data-share]')?.addEventListener('click', () => shareProduct(p));
  bodyTarget.querySelectorAll('[data-gallery-index]').forEach((button) => button.addEventListener('click', () => setProductGalleryImage(Number(button.dataset.galleryIndex))));
  const gallery = bodyTarget.querySelector('.product-gallery');
  let touchStart = null;
  gallery?.addEventListener('touchstart', (event) => {
    const touch = event.changedTouches[0];
    touchStart = touch ? { x: touch.clientX, y: touch.clientY } : null;
  }, { passive: true });
  gallery?.addEventListener('touchend', (event) => {
    const touch = event.changedTouches[0];
    if (!touchStart || !touch || productImages.length < 2) { touchStart = null; return; }
    const deltaX = touch.clientX - touchStart.x;
    const deltaY = touch.clientY - touchStart.y;
    if (Math.abs(deltaX) > 40 && Math.abs(deltaX) > Math.abs(deltaY)) {
      setProductGalleryImage(activeProductGalleryIndex + (deltaX > 0 ? -1 : 1));
    }
    touchStart = null;
  }, { passive: true });
  if (fullPage) showProductPage();
  else modal('productDetailsModal', true);
}
window.openProductDetails = openProductDetails;

async function shareProduct(p) {
  const url = `https://spidernajaf.com/?product=${encodeURIComponent(p.id)}`;
  const title = englishDigits(productName(p));
  if (navigator.share) {
    try { await navigator.share({ title, url }); } catch (e) { if (e?.name !== 'AbortError') showToast(language === 'en' ? 'Could not share.' : 'تعذرت المشاركة.'); }
    return;
  }
  try {
    await navigator.clipboard.writeText(url);
    showToast(language === 'en' ? 'Product link copied.' : 'تم نسخ رابط المنتج.');
  } catch {
    const wa = normalizeWhatsApp(state.settings.whatsappNumber || state.settings.whatsapp || '9647805700503');
    if (wa) window.open(`https://wa.me/${wa}?text=${encodeURIComponent(`${title} - ${url}`)}`, '_blank', 'noopener');
  }
}

function openAvailability(id) {
  const p = state.products.find((item) => item.id === id);
  if (!p) return;
  state.availabilityProductId = id;
  $('availabilityProductName').textContent = englishDigits(`${language === 'en' ? 'Product: ' : 'المنتج: '}${productName(p)}`);
  $('availabilityContact').value = '';
  modal('availabilityModal', true);
}

// ===== Favorites =====
function updateFavoriteBadge() {
  const badge = $('favBadge');
  if (!badge) return;
  badge.textContent = state.favorites.length;
  badge.classList.toggle('hidden', !state.favorites.length);
}

function toggleFavorite(id) {
  state.favorites = state.favorites.includes(id)
    ? state.favorites.filter((i) => i !== id)
    : [...state.favorites, id];
  localStorage.setItem(authUser ? `${FAVORITES_KEY}.${authUser.uid}` : `${FAVORITES_KEY}.guest`, JSON.stringify(state.favorites));
  updateFavoriteBadge();
  renderProducts();
  renderAccount();
  renderFavorites();
  showToast(language === 'en'
    ? (state.favorites.includes(id) ? 'Added to favorites' : 'Removed from favorites')
    : (state.favorites.includes(id) ? 'أُضيف إلى المفضلة' : 'أُزيل من المفضلة'));
}

function loadFavorites() {
  try { state.favorites = JSON.parse(localStorage.getItem(authUser ? `${FAVORITES_KEY}.${authUser.uid}` : `${FAVORITES_KEY}.guest`) || '[]'); }
  catch { state.favorites = []; }
}

function legacyRenderAccount(accountMode = state.accountMode || 'account') {
  if (!$('accountState') || !$('favoritesList')) return;
  updateAccountGreeting();
  state.accountMode = accountMode;
  const box = $('accountState');
  const showAccount = accountMode !== 'favorites';
  const showFavorites = accountMode === 'favorites';
  $('accountModal').querySelector('.modal-head h2').textContent = showFavorites ? t('favorites') : (language === 'en' ? 'Account' : 'حسابي');
  $('accountState').hidden = !showAccount;
  $('favoritesList').hidden = !showFavorites;
  if (authUser) {
    box.innerHTML = accountProfileMarkup();
    $('logoutBtn').addEventListener('click', () => signOut(auth));
    $('phoneLinkForm').addEventListener('submit', (event) => submitPhoneAuth(event, 'register', true));
    $('changePinForm')?.addEventListener('submit', submitChangePin);
    box.querySelectorAll('[data-account-section]').forEach((button) => button.addEventListener('click', () => {
      box.querySelectorAll('[data-account-section]').forEach((item) => item.classList.toggle('active', item === button));
      box.querySelectorAll('[data-account-panel]').forEach((panel) => { panel.hidden = panel.dataset.accountPanel !== button.dataset.accountSection; });
    }));
  } else {
    box.innerHTML = `<div class="auth-intro"><span class="auth-mark"><i class="fa-solid fa-spider"></i></span><div><strong>${language === 'en' ? 'Welcome back' : 'مرحباً بك من جديد'}</strong><small>${t('loginHint')}</small></div></div><div class="account-tabs auth-tabs" role="tablist"><button class="account-tab active" type="button" aria-selected="true">${language === 'en' ? 'Sign in' : 'تسجيل الدخول'}</button><button class="account-tab" id="phoneRegisterBtn" type="button" aria-selected="false">${language === 'en' ? 'Create account' : 'إنشاء حساب'}</button></div><form class="phone-auth-form" id="phoneLoginForm" novalidate><label for="phoneNumberInput">${language === 'en' ? 'Phone number' : 'رقم الهاتف'}</label><input id="phoneNumberInput" required type="tel" dir="ltr" inputmode="tel" autocomplete="tel" placeholder="07XXXXXXXXX"><div class="field-error" data-error-for="phoneNumberInput"></div>${pinFields('loginPassword', language === 'en' ? 'Password or legacy PIN' : 'كلمة المرور أو PIN القديم', 'phonePinInput')}<div class="field-error" data-error-for="phonePinInput"></div><button class="btn btn-primary" type="submit">${language === 'en' ? 'Sign in' : 'تسجيل الدخول'}</button></form><button type="button" class="account-forgot-link" id="forgotPasswordBtn">${language === 'en' ? 'Forgot your password?' : 'نسيت كلمة المرور؟'}</button><div class="auth-divider"><span>${language === 'en' ? 'or' : 'أو'}</span></div><button class="btn btn-google" id="googleSignInBtn" type="button"><i class="fa-brands fa-google"></i> ${t('google')}</button>`;
    $('googleSignInBtn').addEventListener('click', async () => { try { await signInWithPopup(auth, provider); } catch (e) { showToast(`${language === 'en' ? 'Google sign-in failed' : 'تعذر تسجيل Google'}: ${e.code || 'AUTH_ERROR'}`); } });
    $('phoneLoginForm').addEventListener('submit', (event) => submitPhoneAuth(event, 'login', false));
    bindPinInputs(box); $('phoneRegisterBtn').addEventListener('click', () => renderPhoneRegistration()); $('forgotPasswordBtn')?.addEventListener('click', () => showToast(language === 'en' ? 'Use Google recovery or contact support for phone accounts.' : 'استخدم استعادة Google أو تواصل مع الدعم لحسابات الهاتف.'));
  }
  bindPasswordToggles(box);
  const favs = state.products.filter((p) => state.favorites.includes(p.id));
  $('favoritesList').innerHTML = `<h3>${t('favorites')} (${favs.length})</h3>${favs.length ? favs.map((p) => `<article class="favorite-card"><img src="${esc(imageFor(p))}" alt="${esc(productName(p))}"><div class="favorite-card-copy"><strong>${esc(productName(p))}</strong><small>${esc(p.brand || '')}${p.model ? ` · ${esc(p.model)}` : ''}</small><span class="favorite-card-price">${p.builderOnly === true ? builderOnlyLabelMarkup() : productPriceMarkup(p)}</span><span class="stock ${stockLabel(p)[1]}">${esc(stockLabel(p)[0])}</span><div class="favorite-card-actions"><button class="btn btn-outline" type="button" data-favorite-open="${esc(p.id)}">${t('open')}</button>${isAvailable(p) && !p.builderOnly ? `<button class="btn btn-primary" type="button" data-favorite-cart="${esc(p.id)}">${t('addToCart')}</button>` : ''}</div></div></article>`).join('') : `<div class="empty-state">${t('noFavorites')}</div>`}`;
  $('favoritesList').querySelectorAll('[data-favorite-open]').forEach((btn) => btn.addEventListener('click', () => { modal('accountModal', false); openProductDetails(btn.dataset.favoriteOpen); }));
  $('favoritesList').querySelectorAll('[data-favorite-cart]').forEach((btn) => btn.addEventListener('click', () => addToCart(btn.dataset.favoriteCart)));
}

function legacyAccountProfileMarkup() {
  const profile = state.accountProfile || normalizeAccountProfile(authUser, {});
  const value = (field, fallback = 'غير متوفر') => esc(String(profile[field] || fallback));
  const orders = state.accountOrders || [];
  const accountName = profile.firstName || profile.name || authUser?.email || 'الحساب';
  const summary = esc(profile.email || profile.phone || '');
  return `<div class="account-summary"><span class="account-avatar"><i class="fa-solid fa-user"></i></span><div><strong>${esc(accountName)}</strong><small dir="ltr">${summary}</small></div><button class="btn btn-outline account-logout" id="logoutBtn" type="button">${t('logout')}</button></div><nav class="account-nav" aria-label="${language === 'en' ? 'Account sections' : 'أقسام الحساب'}"><button class="active" type="button" data-account-section="details">${language === 'en' ? 'Details' : 'تفاصيل الحساب'}</button><button type="button" data-account-section="orders">${language === 'en' ? 'Orders' : 'الطلبات'}</button><button type="button" data-account-section="delete">${language === 'en' ? 'Delete account' : 'حذف الحساب'}</button></nav><section class="account-panel" data-account-panel="details"><h3>${language === 'en' ? 'Account details' : 'تفاصيل الحساب'}</h3><dl class="account-profile-grid"><div><dt>${language === 'en' ? 'First name' : 'الاسم الأول'}</dt><dd>${value('firstName')}</dd></div><div><dt>${language === 'en' ? 'Last name' : 'الاسم الأخير'}</dt><dd>${value('lastName')}</dd></div><div><dt>${language === 'en' ? 'Email' : 'البريد الإلكتروني'}</dt><dd dir="ltr">${value('email')}</dd></div><div><dt>${language === 'en' ? 'Phone' : 'رقم الهاتف'}</dt><dd dir="ltr">${value('phone')}</dd></div><div><dt>${language === 'en' ? 'Governorate' : 'المحافظة'}</dt><dd>${value('governorate', profile.province || 'غير متوفر')}</dd></div><div><dt>${language === 'en' ? 'City' : 'المدينة'}</dt><dd>${value('city')}</dd></div></dl><details class="account-collapsible"><summary>${language === 'en' ? 'Phone number' : 'رقم الهاتف'}<span>إضافة أو تعديل</span></summary><form class="phone-auth-form" id="phoneLinkForm"><input id="phoneLinkInput" required type="tel" dir="ltr" inputmode="tel" placeholder="07XXXXXXXXX"><div class="password-input-wrap"><input id="phoneLinkPin" required type="password" dir="ltr" autocomplete="new-password" placeholder="كلمة المرور"><button type="button" class="password-toggle" data-password-toggle="phoneLinkPin" aria-label="إظهار كلمة المرور"><i class="fa-solid fa-eye"></i></button></div><div class="password-input-wrap"><input id="phoneLinkConfirm" required type="password" dir="ltr" autocomplete="new-password" placeholder="تأكيد كلمة المرور"><button type="button" class="password-toggle" data-password-toggle="phoneLinkConfirm" aria-label="إظهار كلمة المرور"><i class="fa-solid fa-eye"></i></button></div><button class="btn btn-outline" type="submit">${language === 'en' ? 'Add phone login' : 'إضافة تسجيل الهاتف'}</button></form></details><details class="account-collapsible"><summary>${language === 'en' ? 'Security' : 'الأمان'}<span>${language === 'en' ? 'Change password' : 'تغيير كلمة المرور'}</span></summary><form class="phone-auth-form" id="changePinForm"><div class="password-input-wrap"><input id="currentPinInput" required type="password" dir="ltr" autocomplete="current-password" placeholder="كلمة المرور الحالية"><button type="button" class="password-toggle" data-password-toggle="currentPinInput" aria-label="إظهار كلمة المرور"><i class="fa-solid fa-eye"></i></button></div><div class="password-input-wrap"><input id="newPinInput" required type="password" dir="ltr" autocomplete="new-password" placeholder="كلمة المرور الجديدة"><button type="button" class="password-toggle" data-password-toggle="newPinInput" aria-label="إظهار كلمة المرور"><i class="fa-solid fa-eye"></i></button></div><div class="password-input-wrap"><input id="newPinConfirmInput" required type="password" dir="ltr" autocomplete="new-password" placeholder="تأكيد كلمة المرور الجديدة"><button type="button" class="password-toggle" data-password-toggle="newPinConfirmInput" aria-label="إظهار كلمة المرور"><i class="fa-solid fa-eye"></i></button></div><button class="btn btn-outline" type="submit">${language === 'en' ? 'Change password' : 'تغيير كلمة المرور'}</button></form></details></section><section class="account-panel" data-account-panel="orders" hidden><h3>${language === 'en' ? 'Orders' : 'الطلبات'} (${orders.length})</h3>${orders.length ? `<ul class="account-orders">${orders.map((order) => `<li><span>${esc(order.id)}</span><strong>${esc(String(order.status || 'غير محدد'))}</strong></li>`).join('')}</ul>` : `<p class="account-muted">${language === 'en' ? 'No orders found for this account.' : 'لا توجد طلبات مرتبطة بهذا الحساب.'}</p>`}</section><section class="account-panel account-delete-panel" data-account-panel="delete" hidden><h3>${language === 'en' ? 'Delete account' : 'حذف الحساب'}</h3><p>${language === 'en' ? 'Account deletion requires verified support handling to protect orders and receipts.' : 'حذف الحساب يحتاج إلى معالجة موثقة من الدعم لحماية الطلبات والإيصالات.'}</p><button type="button" class="btn btn-outline" data-account-delete-info>${language === 'en' ? 'Request account deletion' : 'طلب حذف الحساب'}</button></section>`;
}

const ACCOUNT_PROVINCES = ['بغداد', 'البصرة', 'نينوى', 'أربيل', 'النجف', 'كربلاء', 'كركوك', 'الأنبار', 'بابل', 'واسط', 'ميسان', 'ذي قار', 'المثنى', 'القادسية', 'صلاح الدين', 'ديالى', 'دهوك', 'السليمانية'];

function accountProfileMarkup() {
  const profile = state.accountProfile || normalizeAccountProfile(authUser, {});
  const value = (field, fallback = 'غير محدد') => esc(String(profile[field] || fallback));
  const province = profile.province || profile.governorate || '';
  const city = profile.city || '';
  const orders = state.accountOrders || [];
  const accountName = profile.firstName || profile.name || authUser?.email || 'الحساب';
  const summary = esc(profile.email || profile.phone || '');
  const provinceOptions = ACCOUNT_PROVINCES.map((item) => `<option value="${esc(item)}" ${item === province ? 'selected' : ''}>${esc(item)}</option>`).join('');
  const cityOptions = Object.keys(IRAQ_ADDRESS_DATA[province] || {}).map((item) => `<option value="${esc(item)}" ${item === city ? 'selected' : ''}>${esc(item)}</option>`).join('');
  return `<div class="account-summary"><span class="account-avatar"><i class="fa-solid fa-user"></i></span><div><strong>${esc(accountName)}</strong><small dir="ltr">${summary}</small></div><button class="btn btn-outline account-logout" id="logoutBtn" type="button">${t('logout')}</button></div><nav class="account-nav" aria-label="أقسام الحساب"><button class="active" type="button" data-account-section="details">تفاصيل الحساب</button><button type="button" data-account-section="orders">الطلبات</button></nav><section class="account-panel" data-account-panel="details"><h3>تفاصيل الحساب</h3><dl class="account-profile-grid"><div><dt>الاسم الأول</dt><dd>${value('firstName')}</dd></div><div><dt>الاسم الأخير</dt><dd>${value('lastName')}</dd></div><div><dt>البريد الإلكتروني</dt><dd dir="ltr">${value('email')}</dd></div><div><dt>رقم الهاتف</dt><dd dir="ltr">${value('phone')}</dd></div></dl><form class="account-address-form" id="accountAddressForm"><div><label for="accountProvince">المحافظة</label><select id="accountProvince" name="accountProvince" required><option value="">اختر المحافظة...</option>${provinceOptions}</select></div><div><label for="accountCity">المدينة / القضاء</label><select id="accountCity" name="accountCity"><option value="">${province ? 'اختر المدينة / القضاء...' : 'اختر المحافظة أولاً'}</option>${cityOptions}</select></div><button class="btn btn-primary" type="submit">إضافة أو تعديل</button></form><details class="account-collapsible"><summary>الأمان <span>تغيير كلمة المرور</span></summary><form class="phone-auth-form" id="changePinForm"><div class="password-input-wrap"><input id="currentPinInput" required type="password" dir="ltr" placeholder="كلمة المرور الحالية"><button type="button" class="password-toggle" data-password-toggle="currentPinInput" aria-label="إظهار كلمة المرور"><i class="fa-solid fa-eye"></i></button></div><div class="password-input-wrap"><input id="newPinInput" required type="password" dir="ltr" placeholder="كلمة المرور الجديدة"><button type="button" class="password-toggle" data-password-toggle="newPinInput" aria-label="إظهار كلمة المرور"><i class="fa-solid fa-eye"></i></button></div><div class="password-input-wrap"><input id="newPinConfirmInput" required type="password" dir="ltr" placeholder="تأكيد كلمة المرور الجديدة"><button type="button" class="password-toggle" data-password-toggle="newPinConfirmInput" aria-label="إظهار كلمة المرور"><i class="fa-solid fa-eye"></i></button></div><button class="btn btn-outline" type="submit">تغيير كلمة المرور</button></form></details><div class="account-danger-zone"><h3>حذف الحساب</h3><p>حذف الحساب يحتاج إلى معالجة موثقة من الدعم لحماية الطلبات والإيصالات.</p><button type="button" class="btn btn-outline" data-account-delete-info>طلب حذف الحساب</button></div></section><section class="account-panel" data-account-panel="orders" hidden><h3>الطلبات (${orders.length})</h3>${orders.length ? `<ul class="account-orders">${orders.map((order) => `<li><div><strong>#${esc(order.orderNumber || order.id)}</strong><small>${esc(accountOrderStatus(order))} · ${esc(order.deliveryMethod === 'pickup' ? 'استلام من المتجر' : 'توصيل')}</small></div><span>${order.hasHiddenPriceItems === true ? unspecifiedPriceLabel() : formatPrice(order.grandTotal)}</span><button class="btn btn-outline" type="button" data-order-open="${esc(order.id)}">عرض التفاصيل</button></li>`).join('')}</ul>` : `<div class="empty-state">ما عندك طلبات حالياً<br><button class="btn btn-outline" type="button" data-orders-browse>تصفح المنتجات.</button></div>`}</section>`;
}

async function saveAccountAddress(event) {
  event.preventDefault();
  if (!authUser) return;
  const form = event.currentTarget;
  const province = form.querySelector('[name="accountProvince"]')?.value || '';
  const city = form.querySelector('[name="accountCity"]')?.value || '';
  if (!province) return;
  const submit = form.querySelector('button[type="submit"]');
  submit.disabled = true;
  try {
    await update(ref(db, `profiles/${authUser.uid}`), { province, governorate: province, city, updatedAt: Date.now() });
    const readBack = await get(ref(db, `profiles/${authUser.uid}`));
    if (!readBack.exists() || readBack.val()?.province !== province || readBack.val()?.governorate !== province || String(readBack.val()?.city || '') !== city) throw new Error('PROFILE_READ_BACK_MISMATCH');
    state.accountProfile = normalizeAccountProfile(authUser, readBack.val());
    renderAccount('account');
    showToast(language === 'en' ? 'Address saved.' : 'تم حفظ المحافظة والمدينة.');
  } catch (error) {
    console.error('ACCOUNT_ADDRESS_SAVE_FAILED', { code: error?.code || error?.message || 'PROFILE_WRITE_FAILED' });
    showToast(language === 'en' ? 'Could not save the address.' : 'تعذر حفظ المحافظة.');
  } finally { submit.disabled = false; }
}

function accountOrderStatus(order) {
  const status = String(order?.status || '').trim();
  const labels = { pending: 'قيد المراجعة', confirmed: 'تم التأكيد', preparing: 'قيد التجهيز', ready: 'جاهز', out_for_delivery: 'خرج للتوصيل', completed: 'مكتمل', cancelled: 'ملغي', جديد: 'قيد المراجعة', مكتمل: 'مكتمل', ملغي: 'ملغي' };
  return labels[status] || status || 'غير محدد';
}

function renderOrderDetails(order) {
  const items = Array.isArray(order?.items) ? order.items : Object.values(order?.items || {});
  const money = (value) => formatPrice(Number(value) || 0);
  const date = order?.timestamp || order?.createdAt;
  $('orderDetailsTitle').textContent = `${language === 'en' ? 'Order' : 'الطلب'} #${order?.orderNumber || order?.id || ''}`;
  const totalDiscount = Number(order?.builderInvoiceDiscount || 0);
  const onRequest = unspecifiedPriceLabel();
  const hasHidden = order?.hasHiddenPriceItems === true || items.some((item) => item.priceVisible === false);
  $('orderDetailsContent').innerHTML = `<div class="order-detail-summary"><div><span>رقم الطلب</span><strong>${esc(order?.orderNumber || order?.id || '—')}</strong></div><div><span>التاريخ</span><strong>${esc(date ? new Date(Number(date)).toLocaleString('ar-IQ') : '—')}</strong></div><div><span>الحالة</span><strong>${esc(accountOrderStatus(order))}</strong></div><div><span>طريقة الاستلام</span><strong>${order?.deliveryMethod === 'pickup' ? 'استلام من المتجر' : 'توصيل'}</strong></div></div><ul class="order-detail-items">${items.length ? items.map((item) => { const itemPrice = item.priceVisible === false ? onRequest : money(item.unit_price ?? item.price); const line = item.priceVisible === false ? onRequest : money(item.line_total ?? ((item.unit_price ?? item.price ?? 0) * (item.qty || item.quantity || 1))); return `<li><div><strong>${esc(item.name || item.product_name || item.productName || 'منتج')}</strong><small>الكمية: ${esc(item.qty || item.quantity || 1)} · سعر الشراء: ${esc(itemPrice)}</small></div><strong>${esc(line)}</strong></li>`; }).join('') : '<li>لا توجد تفاصيل منتجات محفوظة.</li>'}</ul><dl class="order-detail-totals"><div><dt>الخصم</dt><dd>${hasHidden ? onRequest : money(totalDiscount)}</dd></div><div><dt>التوصيل</dt><dd>${money(order?.deliveryFee)}</dd></div><div><dt>الإجمالي</dt><dd>${hasHidden ? onRequest : money(order?.grandTotal)}</dd></div></dl>${order?.deliveryMethod !== 'pickup' ? `<div class="order-detail-address"><strong>عنوان التوصيل</strong><p>${esc([order?.governorate, order?.district || order?.city, order?.subdistrict, order?.neighborhood, order?.addressDetails || order?.address].filter(Boolean).join('، ') || 'غير محفوظ')}</p></div>` : ''}`;
  modal('orderDetailsModal', true);
}

function renderFavorites() {
  const root = $('favoritesList');
  if (!root) return;
  const favs = state.products.filter((p) => state.favorites.includes(p.id));
  root.innerHTML = `<h3>${t('favorites')} (${favs.length})</h3>${favs.length ? favs.map((p) => `<article class="favorite-card"><img src="${esc(imageFor(p))}" alt="${esc(productName(p))}"><div class="favorite-card-copy"><strong>${esc(productName(p))}</strong><small>${esc(p.brand || '')}${p.model ? ` · ${esc(p.model)}` : ''}</small><span class="favorite-card-price">${p.builderOnly === true ? builderOnlyLabelMarkup() : productPriceMarkup(p)}</span><span class="stock ${stockLabel(p)[1]}">${esc(stockLabel(p)[0])}</span><div class="favorite-card-actions"><button class="btn btn-outline" type="button" data-favorite-open="${esc(p.id)}">${t('open')}</button>${isAvailable(p) && !p.builderOnly ? `<button class="btn btn-primary" type="button" data-favorite-cart="${esc(p.id)}">${t('addToCart')}</button>` : ''}</div></div></article>`).join('') : `<div class="empty-state">${language === 'en' ? 'You have no favorite products yet.' : 'ما عندك منتجات بالمفضلة حالياً'}<br><button class="btn btn-outline" type="button" data-favorites-browse>${language === 'en' ? 'Browse products' : 'تصفح المنتجات'}</button></div>`}`;
  root.querySelectorAll('[data-favorite-open]').forEach((btn) => btn.addEventListener('click', () => { modal('favoritesModal', false); openProductDetails(btn.dataset.favoriteOpen); }));
  root.querySelectorAll('[data-favorite-cart]').forEach((btn) => btn.addEventListener('click', () => addToCart(btn.dataset.favoriteCart)));
  root.querySelector('[data-favorites-browse]')?.addEventListener('click', () => modal('favoritesModal', false));
}

function renderAccount(accountMode = 'account') {
  if (!$('accountState')) return;
  updateAccountGreeting();
  const box = $('accountState');
  if (!authUser) { state.accountMode = 'account'; box.hidden = false; box.innerHTML = `<p>${t('loginHint')}</p><button class="btn btn-google" id="googleSignInBtn" type="button"><i class="fa-brands fa-google"></i> ${t('google')}</button><button class="btn btn-outline" id="phoneRegisterBtn" type="button">${t('phoneOtp')}</button>`; $('googleSignInBtn').addEventListener('click', async () => { try { await signInWithPopup(auth, provider); } catch (e) { showToast(`${language === 'en' ? 'Google sign-in failed' : 'تعذر تسجيل Google'}: ${e.code || 'AUTH_ERROR'}`); } }); $('phoneRegisterBtn').addEventListener('click', renderPhoneLogin); return; }
  box.hidden = false;
  box.innerHTML = accountProfileMarkup();
  box.insertAdjacentHTML('beforeend', `<details class="account-collapsible"><summary>رقم الهاتف <span>إضافة أو تعديل</span></summary><form class="phone-auth-form" id="phoneLinkForm"><input id="phoneLinkInput" required type="tel" dir="ltr" inputmode="tel" placeholder="07XXXXXXXXX"><input id="phoneLinkPin" required type="password" dir="ltr" placeholder="كلمة المرور"><input id="phoneLinkConfirm" required type="password" dir="ltr" placeholder="تأكيد كلمة المرور"><button class="btn btn-outline" type="submit">إضافة تسجيل الهاتف</button></form></details>`);
  $('logoutBtn')?.addEventListener('click', () => signOut(auth));
  $('phoneLinkForm')?.addEventListener('submit', (event) => submitPhoneAuth(event, 'register', true));
  $('changePinForm')?.addEventListener('submit', submitChangePin);
  $('accountAddressForm')?.addEventListener('submit', saveAccountAddress);
  $('accountProvince')?.addEventListener('change', (event) => { const cities = Object.keys(IRAQ_ADDRESS_DATA[event.target.value] || {}); const city = $('accountCity'); if (city) { city.innerHTML = `<option value="">اختر المدينة / القضاء...</option>${cities.map((item) => `<option value="${esc(item)}">${esc(item)}</option>`).join('')}`; } });
  box.querySelectorAll('[data-account-section]').forEach((button) => button.addEventListener('click', () => { box.querySelectorAll('[data-account-section]').forEach((item) => item.classList.toggle('active', item === button)); box.querySelectorAll('[data-account-panel]').forEach((panel) => { panel.hidden = panel.dataset.accountPanel !== button.dataset.accountSection; }); }));
  box.querySelectorAll('[data-order-open]').forEach((button) => button.addEventListener('click', () => renderOrderDetails(state.accountOrders.find((order) => order.id === button.dataset.orderOpen))));
  bindPasswordToggles(box);
}

function renderPhoneRegistration() {
  const box = $('accountState');
  box.innerHTML = `<div class="auth-intro"><span class="auth-mark"><i class="fa-solid fa-spider"></i></span><div><strong>${language === 'en' ? 'Create your account' : 'أنشئ حسابك في SPIDER'}</strong><small>${language === 'en' ? 'Your details stay linked to your current account profile.' : 'بياناتك تبقى مرتبطة بملف الحساب الحالي.'}</small></div></div><div class="account-tabs auth-tabs" role="tablist"><button class="account-tab" id="phoneLoginTab" type="button" aria-selected="false">${language === 'en' ? 'Sign in' : 'تسجيل الدخول'}</button><button class="account-tab active" type="button" aria-selected="true">${language === 'en' ? 'Create account' : 'إنشاء حساب'}</button></div><form class="phone-auth-form" id="phoneRegisterForm" novalidate><label for="phoneFirstNameInput">${language === 'en' ? 'First name' : 'الاسم الأول'}</label><input id="phoneFirstNameInput" required type="text" autocomplete="given-name"><div class="field-error" data-error-for="phoneFirstNameInput"></div><label for="phoneLastNameInput">${language === 'en' ? 'Last name' : 'الاسم الأخير'}</label><input id="phoneLastNameInput" required type="text" autocomplete="family-name"><div class="field-error" data-error-for="phoneLastNameInput"></div><label for="phoneEmailInput">${language === 'en' ? 'Email' : 'البريد الإلكتروني'}</label><input id="phoneEmailInput" required type="email" dir="ltr" autocomplete="email" placeholder="name@example.com"><div class="field-error" data-error-for="phoneEmailInput"></div><label for="phoneRegisterInput">${language === 'en' ? 'Phone number' : 'رقم الهاتف'}</label><input id="phoneRegisterInput" required type="tel" dir="ltr" inputmode="tel" placeholder="07XXXXXXXXX"><div class="field-error" data-error-for="phoneRegisterInput"></div>${pinFields('registerPassword', language === 'en' ? 'Choose password' : 'اختر كلمة المرور', 'phoneRegisterPin')}<div class="field-error" data-error-for="phoneRegisterPin"></div>${pinFields('confirmPassword', language === 'en' ? 'Confirm password' : 'تأكيد كلمة المرور', 'phoneRegisterConfirm')}<div class="field-error" data-error-for="phoneRegisterConfirm"></div><button class="btn btn-primary" type="submit">${language === 'en' ? 'Create account' : 'إنشاء الحساب'}</button></form>`;
  $('phoneRegisterForm').addEventListener('submit', (event) => submitPhoneAuth(event, 'register', false));
  bindPinInputs(box); $('phoneLoginTab').addEventListener('click', renderPhoneLogin);
}

function renderPhoneLogin() {
  const box = $('accountState');
  box.innerHTML = `<div class="auth-intro"><span class="auth-mark"><i class="fa-solid fa-spider"></i></span><div><strong>${language === 'en' ? 'Welcome back' : 'مرحباً بك من جديد'}</strong><small>${language === 'en' ? 'Sign in to continue to your account.' : 'سجّل الدخول للمتابعة إلى حسابك.'}</small></div></div><div class="account-tabs auth-tabs" role="tablist"><button class="account-tab active" type="button" aria-selected="true">${language === 'en' ? 'Sign in' : 'تسجيل الدخول'}</button><button class="account-tab" id="phoneRegisterTab" type="button" aria-selected="false">${language === 'en' ? 'Create account' : 'إنشاء حساب'}</button></div><form class="phone-auth-form" id="phoneLoginForm" novalidate><label for="phoneNumberInput">${language === 'en' ? 'Phone number' : 'رقم الهاتف'}</label><input id="phoneNumberInput" required type="tel" dir="ltr" inputmode="tel" autocomplete="tel" placeholder="07XXXXXXXXX"><div class="field-error" data-error-for="phoneNumberInput"></div>${pinFields('loginPassword', language === 'en' ? 'Password or legacy PIN' : 'كلمة المرور أو PIN القديم', 'phonePinInput')}<div class="field-error" data-error-for="phonePinInput"></div><button class="btn btn-primary" type="submit">${language === 'en' ? 'Sign in' : 'تسجيل الدخول'}</button></form><button type="button" class="account-forgot-link" id="forgotPasswordBtn">${language === 'en' ? 'Forgot your password?' : 'نسيت كلمة المرور؟'}</button>`;
  $('phoneLoginForm').addEventListener('submit', (event) => submitPhoneAuth(event, 'login', false));
  bindPinInputs(box);
  $('phoneRegisterTab').addEventListener('click', renderPhoneRegistration);
  $('forgotPasswordBtn')?.addEventListener('click', () => showToast(language === 'en' ? 'Use Google recovery or contact support for phone accounts.' : 'استخدم استعادة Google أو تواصل مع الدعم لحسابات الهاتف.'));
}

function pinFields(group, label, firstId) { return `<div class="pin-field-group"><label for="${firstId}">${label}</label><div class="password-input-wrap"><input id="${firstId}" type="password" dir="ltr" autocomplete="new-password" aria-label="${label}"><button type="button" class="password-toggle" data-password-toggle="${firstId}" aria-label="إظهار كلمة المرور"><i class="fa-solid fa-eye"></i></button></div></div>`; }
function bindPasswordToggles(root) { root.querySelectorAll('[data-password-toggle]').forEach((button) => button.addEventListener('click', () => { const input = $(button.dataset.passwordToggle); if (!input) return; input.type = input.type === 'password' ? 'text' : 'password'; button.setAttribute('aria-label', input.type === 'password' ? 'إظهار كلمة المرور' : 'إخفاء كلمة المرور'); })); }
function bindPinInputs(root) { bindPasswordToggles(root); }
function readPin(firstId) { return $(firstId)?.value || ''; }
function setFieldError(form, id, message = '') { const target = form.querySelector(`[data-error-for="${id}"]`); if (target) target.textContent = message; form.querySelector(`#${id}`)?.classList.toggle('input-error', Boolean(message)); }

async function submitPhoneAuth(event, mode, linkExisting) {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('button[type="submit"]');
  if (submit.disabled) return;
  const isLink = Boolean(linkExisting);
  const phone = $(isLink ? 'phoneLinkInput' : mode === 'login' ? 'phoneNumberInput' : 'phoneRegisterInput')?.value.trim();
  const password = String(isLink ? $('phoneLinkPin')?.value.trim() : readPin(mode === 'login' ? 'phonePinInput' : 'phoneRegisterPin'));
  const confirmPassword = String(isLink ? $('phoneLinkConfirm')?.value.trim() : readPin('phoneRegisterConfirm'));
  const firstName = mode === 'register' && !isLink ? $('phoneFirstNameInput')?.value.trim() || '' : '';
  const lastName = mode === 'register' && !isLink ? $('phoneLastNameInput')?.value.trim() || '' : '';
  const email = mode === 'register' && !isLink ? $('phoneEmailInput')?.value.trim() || '' : '';
  const name = [firstName, lastName].filter(Boolean).join(' ');
  const legacyPin = /^\d{4}$/.test(englishDigits(password));
  const validPassword = /^\S{6,128}$/.test(password);
  const credentialValid = mode === 'login' && !isLink ? (legacyPin || validPassword) : validPassword;
  const errors = !isLink && mode === 'register' && !firstName ? ['phoneFirstNameInput', language === 'en' ? 'First name is required.' : 'الاسم الأول مطلوب.'] : !isLink && mode === 'register' && !lastName ? ['phoneLastNameInput', language === 'en' ? 'Last name is required.' : 'الاسم الأخير مطلوب.'] : !isLink && mode === 'register' && !/^\S+@\S+\.\S+$/.test(email) ? ['phoneEmailInput', language === 'en' ? 'Enter a valid email.' : 'أدخل بريداً إلكترونياً صحيحاً.'] : !/^07[3-9][0-9]{8}$/.test(englishDigits(phone).replace(/\s/g, '')) ? [isLink ? 'phoneLinkInput' : mode === 'login' ? 'phoneNumberInput' : 'phoneRegisterInput', language === 'en' ? 'Enter a valid Iraqi phone number.' : 'أدخل رقم هاتف عراقي صحيح.'] : !credentialValid ? [isLink ? 'phoneLinkPin' : mode === 'login' ? 'phonePinInput' : 'phoneRegisterPin', language === 'en' ? 'Use a password of 6–128 characters without spaces.' : 'استخدم كلمة مرور من 6 إلى 128 حرفاً بدون مسافات.'] : mode === 'register' && password !== confirmPassword ? ['phoneRegisterConfirm', language === 'en' ? 'Passwords do not match.' : 'كلمتا المرور غير متطابقتين.'] : null;
  if (errors) { setFieldError(form, errors[0], errors[1]); return; }
  submit.disabled = true; const originalLabel = submit.textContent; submit.textContent = mode === 'login' ? (language === 'en' ? 'Signing in...' : 'جاري تسجيل الدخول...') : (language === 'en' ? 'Creating account...' : 'جاري إنشاء الحساب...');
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (isLink && authUser) headers.Authorization = `Bearer ${await authUser.getIdToken()}`;
    const payload = { phone, password };
    if (mode === 'register') { payload.firstName = isLink ? '' : firstName; payload.lastName = isLink ? '' : lastName; payload.email = isLink ? '' : email; payload.name = isLink ? (authUser?.displayName || authUser?.email || 'Customer') : name; payload.confirmPassword = confirmPassword; }
    const response = await fetch(`${BACKEND_URL}/api/auth/phone/${mode}`, { method: 'POST', headers, body: JSON.stringify(payload) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'AUTH_ERROR');
    if (data.customToken) await signInWithCustomToken(auth, data.customToken);
    showToast(language === 'en' ? (mode === 'login' ? 'Signed in successfully.' : 'Account created successfully.') : (mode === 'login' ? 'تم تسجيل الدخول بنجاح.' : 'تم إنشاء الحساب بنجاح.'));
  } catch (error) {
    const messages = { NAME_REQUIRED: 'الاسم مطلوب.', PIN_CONFIRMATION_MISMATCH: 'كلمتا المرور غير متطابقتين.', INVALID_PHONE_OR_PIN: 'تحقق من رقم الهاتف وكلمة المرور.', PHONE_ALREADY_REGISTERED: 'رقم الهاتف مستخدم مسبقاً', AUTH_INVALID_CREDENTIALS: 'رقم الهاتف أو كلمة المرور غير صحيحة', AUTH_RATE_LIMITED: 'محاولات كثيرة. حاول لاحقاً.', AUTH_BACKEND_NOT_CONFIGURED: 'تسجيل الهاتف غير مهيأ على الخادم.', AUTH_DATABASE_ERROR: 'تعذر حفظ الحساب حالياً.', AUTH_TOKEN_SIGNING_ERROR: 'تعذر إكمال تسجيل الدخول حالياً.' };
    const field = error.message === 'NAME_REQUIRED' ? 'phoneFirstNameInput' : error.message === 'PIN_CONFIRMATION_MISMATCH' ? 'phoneRegisterConfirm' : error.message === 'INVALID_PHONE_OR_PIN' ? (mode === 'login' ? 'phonePinInput' : 'phoneRegisterPin') : null;
    if (field) setFieldError(form, field, language === 'en' ? (error.message === 'NAME_REQUIRED' ? 'Name is required.' : error.message === 'PIN_CONFIRMATION_MISMATCH' ? 'Passwords do not match.' : 'Check the phone number and password.') : messages[error.message]); else showToast(language === 'en' ? 'Could not complete the request.' : (messages[error.message] || 'تعذر إكمال الطلب.'));
  } finally { submit.disabled = false; submit.textContent = originalLabel; }
}

async function submitChangePin(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('button[type="submit"]');
  const currentPassword = $('currentPinInput').value.trim();
  const newPassword = $('newPinInput').value.trim();
  const confirmPassword = $('newPinConfirmInput').value.trim();
  const legacyCurrentPin = /^\d{4}$/.test(englishDigits(currentPassword));
  if ((!legacyCurrentPin && !/^\S{6,128}$/.test(currentPassword)) || !/^\S{6,128}$/.test(newPassword) || newPassword !== confirmPassword) { showToast(language === 'en' ? 'Use a valid current credential and a new password of at least 6 characters.' : 'استخدم كلمة المرور الحالية الصحيحة وكلمة مرور جديدة من 6 أحرف على الأقل.'); return; }
  submit.disabled = true;
  try {
    const response = await fetch(`${BACKEND_URL}/api/auth/phone/change-pin`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await authUser.getIdToken()}` }, body: JSON.stringify({ phone: authUser.phoneNumber || '00000000000', currentPassword, newPassword, confirmPassword }) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'AUTH_ERROR');
    form.reset(); showToast(language === 'en' ? 'Password changed successfully.' : 'تم تغيير كلمة المرور بنجاح.');
  } catch (error) { showToast(language === 'en' ? 'Could not change password.' : (error.message === 'AUTH_INVALID_CREDENTIALS' ? 'كلمة المرور الحالية غير صحيحة.' : 'تعذر تغيير كلمة المرور.')); }
  finally { submit.disabled = false; }
}

// ===== Chatbot =====
function openChat() { if ($('chatbotContainer').classList.contains('hidden')) { $('chatbotContainer').classList.remove('hidden'); setScrollLock(true); } }
function closeChat() { if (!$('chatbotContainer').classList.contains('hidden')) { $('chatbotContainer').classList.add('hidden'); setScrollLock(false); } }

const CHAT_STATE_KEY = 'spider.chat.state.v1';
let chatState = (() => { try { return JSON.parse(localStorage.getItem(CHAT_STATE_KEY) || '{}'); } catch { return {}; } })();
function saveChatState() { try { localStorage.setItem(CHAT_STATE_KEY, JSON.stringify(chatState)); } catch {} }

function appendChat(text, user = false, products = []) {
  const msg = document.createElement('div');
  msg.className = `message ${user ? 'user-message' : 'bot-message'}`;
  msg.textContent = englishDigits(text);
  products.forEach((p) => {
    const card = document.createElement('div');
    card.className = 'chat-product';
    const chatPrice = p.priceVisible === false ? unspecifiedPriceLabel() : formatPrice(validPrice(p.price) ?? productPrice(p));
    card.innerHTML = `<img src="${esc(p.image || imageFor(p))}" alt=""><div><strong>${esc(productName(p))}</strong><span>${p.builderOnly === true ? builderOnlyLabelMarkup() : chatPrice}</span><small>${p.available ? (language === 'en' ? 'Available' : 'متوفر') : (language === 'en' ? 'Unavailable' : 'غير متوفر')}</small><div class="chat-product-actions"><button type="button" data-chat-open>عرض المنتج</button>${p.builderOnly === true ? '' : '<button type="button" data-chat-cart>أضف للسلة</button>'}</div></div>`;
    card.querySelector('[data-chat-open]').addEventListener('click', (e) => { e.stopPropagation(); openProductDetails(p.id); });
    card.querySelector('[data-chat-cart]').addEventListener('click', (e) => { e.stopPropagation(); if (p.available) { addToCart(p.id); showToast(t('added')); } });
    card.addEventListener('click', () => openProductDetails(p.id));
    msg.append(card);
  });
  $('chatMessages').append(msg);
  $('chatMessages').scrollTop = $('chatMessages').scrollHeight;
}

function setChatBusy(busy) {
  $('sendChatBtn').disabled = busy;
  $('chatInput').disabled = busy;
  $('chatQuickReplies').querySelectorAll('button').forEach((button) => { button.disabled = busy; });
}

function appendTyping() {
  const msg = document.createElement('div');
  msg.className = 'message bot-message chat-typing';
  msg.id = 'chatTyping';
  msg.innerHTML = `<span>${language === 'en' ? 'Thinking' : 'جاري التفكير'}</span><i></i><i></i><i></i>`;
  $('chatMessages').append(msg);
  $('chatMessages').scrollTop = $('chatMessages').scrollHeight;
}

function chatAllowsOverBudget(text) { return /(ممكن\s*(أزيد|ازيد)|زيدلي|أقرب\s*شي\s*فوق|حتى\s*لو\s*أغلى|حتى\s*لو\s*اغلى|over\s*budget|more\s*expensive)/i.test(englishDigits(text)); }
function chatBudgetFromText(text) {
  const value = englishDigits(text).match(/(?:^|\s)(?:ميزانيتي|بحدود|حدودي|عندي|تحت|لا\s*يتجاوز|ما\s*أريد\s*أتجاوز|ما\s*اريد\s*اتجاوز)\s*(\d[\d,.]*|خمسين|مئة|مائه|عشرين|ثلاثين|أربعين|خمسين|ستين|سبعين|ثمانين|تسعين)\s*(ألف|الف|آلاف|k)?/i);
  if (!value) return null;
  const words = { خمسين: 50, مئة: 100, مائه: 100, عشرين: 20, ثلاثين: 30, أربعين: 40, اربعين: 40, ستين: 60, سبعين: 70, ثمانين: 80, تسعين: 90 };
  const raw = Number(value[1].replace(/[^0-9]/g, '')) || words[value[1]];
  let budget = Number.isFinite(raw) ? raw * (value[2] || raw < 1000 ? 1000 : 1) : null;
  const increase = englishDigits(text).match(/(?:^|\s)(?:زيدلي|أزيد|ازيد)\s*(\d[\d,.]*)\s*(ألف|الف|آلاف|k)?/i);
  if (increase && budget) { const extra = Number(increase[1].replace(/[^0-9]/g, '')); budget += extra * (increase[2] || extra < 1000 ? 1000 : 1); }
  return budget;
}

async function respondChat(text) {
  const body = { message: text.slice(0, 600), language, state: chatState, history: [...document.querySelectorAll('#chatMessages .message')].slice(-6).map((m) => ({ role: m.classList.contains('user-message') ? 'user' : 'assistant', content: m.textContent.slice(0, 500) })) };
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (authUser) headers.Authorization = `Bearer ${await authUser.getIdToken()}`;
    const response = await fetch(`${BACKEND_URL}/api/store/chat`, { method: 'POST', headers, body: JSON.stringify(body) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || data.code || 'CHAT_UNAVAILABLE');
    chatState = data.state || chatState; saveChatState();
    const budget = chatBudgetFromText(text);
    const hasNumericIncrease = /(?:زيدلي|أزيد|ازيد)\s*\d/i.test(englishDigits(text));
    const products = Array.isArray(data.products) ? data.products.filter((product) => !budget || product.priceVisible === false || (!hasNumericIncrease && chatAllowsOverBudget(text)) || Number(product.price) <= budget) : [];
    appendChat(data.reply || (language === 'en' ? 'Please try again.' : 'جرّب مرة ثانية.'), false, products.slice(0, 3));
  } catch (error) {
    const chat = state.settings.chatbotSettings || state.settings;
    const unavailable = language === 'en' ? (chat.aiUnavailableEn || 'The assistant is currently unavailable. Please try again later.') : (chat.aiUnavailableAr || 'المساعد غير متاح حالياً، جرّب مرة ثانية بعد شوي.');
    appendChat(error?.message === 'CHATBOT_DISABLED'
      ? (language === 'en' ? 'The assistant is disabled by the store settings.' : 'المساعد متوقف من إعدادات المتجر حالياً.')
      : (language === 'en' ? 'Something went wrong. Please try again.' : 'صار خلل بسيط، جرّب مرة ثانية.'));
  } finally {
    $('chatTyping')?.remove();
    setChatBusy(false);
    $('chatInput').focus();
  }
}

function handleChat() {
  const input = $('chatInput');
  if ($('sendChatBtn')?.disabled) return;
  const text = input.value.trim();
  if (!text) return;
  appendChat(text, true);
  input.value = '';
  appendTyping();
  setChatBusy(true);
  respondChat(text);
}

function normalizeIraqPhone(value) {
  const digits = englishDigits(value).replace(/[^0-9+]/g, '').replace(/^00/, '+');
  if (/^07[3-9][0-9]{8}$/.test(digits)) return `+964${digits.slice(1)}`;
  if (/^\+9647[3-9][0-9]{8}$/.test(digits)) return digits;
  if (/^9647[3-9][0-9]{8}$/.test(digits)) return `+${digits}`;
  return '';
}
// ===== Checkout =====
function openCheckout() {
  const unavailable = state.cart.find((item) => !cartProduct(item) || !canPurchaseProduct(cartProduct(item)));
  if (unavailable) {
    showToast(language === 'en' ? `Remove unavailable product: ${cartItemLabel(unavailable)}` : `أزل المنتج غير المتوفر: ${cartItemLabel(unavailable)}`);
    openCart();
    return;
  }
  const total = state.cart.reduce((sum, item) => { const p = cartProduct(item); return sum + (p && priceInfo(p).purchasable ? (item.builderSource ? builderProductPrice(p) : productPrice(p)) * item.qty : 0); }, 0);
  const checkoutForm = $('checkoutForm');
  if (checkoutForm) checkoutForm.dataset.hiddenPrice = 'false';
  $('checkoutSubtotal').textContent = formatPrice(total);
  updateCheckoutFulfilment(total);
  closeCart();
  modal('checkoutModal', true);
}

function requestId() { return crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`; }

function checkoutPayload(form) {
  const data = new FormData(form);
  const deliveryMethod = data.get('deliveryMethod') === 'pickup' ? 'pickup' : 'delivery';
  const builderPartByProductId = Object.fromEntries(builderParts.flatMap((part) => builderSelectionIds(part.id).map((productId) => [String(productId), part.id])));
  const items = state.cart.map((i) => ({ id: String(i.id), qty: Number(i.qty), source: i.builderSource ? 'builder' : 'store', ...(i.builderSource && builderPartByProductId[String(i.id)] ? { builderPart: builderPartByProductId[String(i.id)] } : {}) })).filter((i) => i.id && Number.isInteger(i.qty) && i.qty > 0 && i.qty <= 100);
  if (!items.length || items.length !== state.cart.length) throw new Error('CART_INVALID');
  return { requestId: requestId(), items, pricingTier: normalizePricingTier(state.accountProfile), deliveryMethod, customer: { name: String(data.get('customerName') || '').trim(), phone: String(data.get('customerPhone') || '').trim(), email: String(state.accountProfile?.email || authUser?.email || '').trim(), governorate: String(data.get('governorate') || '').trim(), district: String(data.get('district') || '').trim(), subdistrict: String(data.get('subdistrict') || '').trim(), neighborhood: String(data.get('neighborhood') || '').trim(), addressDetails: String(data.get('addressDetails') || '').trim(), notes: String(data.get('notes') || '').trim() } };
}

function updateCheckoutFulfilment(subtotal = null) {
  const form = $('checkoutForm');
  if (!form) return;
  const method = form.querySelector('input[name="deliveryMethod"]:checked')?.value === 'pickup' ? 'pickup' : 'delivery';
  const delivery = method === 'delivery';
  $('deliveryFields')?.toggleAttribute('hidden', !delivery);
  ['orderGov', 'orderDistrict', 'orderAddress'].forEach((id) => $(id)?.toggleAttribute('required', delivery));
  const total = subtotal ?? (Number(String($('checkoutSubtotal')?.textContent || '').replace(/[^0-9.]/g, '')) || 0);
  const fee = delivery ? Number(deliveryFee || 0) : 0;
  $('checkoutDeliveryFee').textContent = formatPrice(fee);
  $('checkoutDeliveryRow')?.toggleAttribute('hidden', !delivery);
  $('checkoutTotal').textContent = formatPrice(total + fee);
}

function checkoutDebugSummary(payload) {
  const items = payload.items || [];
  const subtotal = items.reduce((sum, item) => {
    const cartItem = state.cart.find((entry) => String(entry.id) === String(item.id));
    const product = cartItem ? cartProduct(cartItem) : null;
    const unitPrice = cartItem?.builderSource ? builderProductPrice(product) : productPrice(product);
    return sum + (Number(unitPrice) || 0) * Number(item.qty || 0);
  }, 0);
  return { itemCount: items.length, productIds: items.map((item) => item.id), quantities: items.map((item) => item.qty), subtotal, deliveryFee: Number(deliveryFee || 0), total: subtotal + Number(deliveryFee || 0), orderType: items.some((item) => item.source === 'builder') ? 'builder' : 'normal', builderItems: items.filter((item) => item.source === 'builder').length };
}

async function submitCheckout(event) {
  event.preventDefault();
  const submit = event.currentTarget.querySelector('button[type="submit"]');
  const label = submit.textContent;
  try {
    const payload = checkoutPayload(event.currentTarget);
    const debugSummary = checkoutDebugSummary(payload);
    console.log('Checkout payload summary', debugSummary);
    submit.disabled = true; submit.textContent = language === 'en' ? 'Validating and saving...' : 'جارٍ التحقق والحفظ...';
    const headers = { 'Content-Type': 'application/json', 'X-Request-Id': payload.requestId };
    if (authUser) headers.Authorization = `Bearer ${await authUser.getIdToken()}`;
    const response = await fetch(`${BACKEND_URL}/api/store/checkout`, { method: 'POST', headers, body: JSON.stringify(payload) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.success) {
      console.error('Checkout failed', { status: response.status, code: result.code || result.error || 'CHECKOUT_FAILED', message: result.message || null, validationStage: result.validationStage || null, details: result.details || null, requestId: payload.requestId, summary: debugSummary });
      throw new Error(result.error || result.code || 'CHECKOUT_FAILED');
    }
    const orderSnapshot = { ...result, deliveryMethod: payload.deliveryMethod, orderId: result.orderId, orderNumber: result.orderNumber, timestamp: Date.now(), customerName: payload.customer.name, customerPhone: payload.customer.phone, governorate: payload.customer.governorate, district: payload.customer.district, subdistrict: payload.customer.subdistrict, neighborhood: payload.customer.neighborhood, addressDetails: payload.customer.addressDetails, notes: payload.customer.notes, items: result.items || [] };
    orderSnapshot.whatsappMessage = result.whatsappMessage || '';
    pendingReceipt = { order: orderSnapshot, language, whatsappNumber: result.whatsappNumber || storeWhatsAppNumber() };
    state.cart = []; renderCart(); modal('checkoutModal', false);
    const successNumber = $('orderSuccessNumber'); if (successNumber) successNumber.textContent = `${language === 'en' ? 'Order number' : 'رقم الطلب'}: ${result.orderNumber}`;
    $('orderSuccessTitle').textContent = language === 'en' ? 'Order created successfully' : 'تم إنشاء الطلب بنجاح';
    setReceiptShareMode();
    modal('orderSuccessModal', true);
  } catch (e) {
    const code = e.message;
    const unavailableMatch = String(code || '').match(/^PRODUCT_UNAVAILABLE_(.+)$/);
    if (unavailableMatch) {
      const unavailableItem = state.cart.find((item) => String(item.id) === unavailableMatch[1]);
      showToast(language === 'en' ? `Product unavailable: ${cartItemLabel(unavailableItem) || unavailableMatch[1]}. Remove it from your cart.` : `المنتج «${cartItemLabel(unavailableItem) || unavailableMatch[1]}» لم يعد متوفراً. أزله من السلة ثم أعد المحاولة.`);
    } else showToast(code === 'ORDER_BACKEND_NOT_CONFIGURED'
      ? (language === 'en' ? 'Checkout is paused: the Worker needs the Firebase secret before saving.' : 'إتمام الطلب متوقف: يحتاج Worker إلى سر Firebase قبل الحفظ.')
      : code === 'DELIVERY_FEE_NOT_CONFIGURED'
        ? (language === 'en' ? 'Set the delivery fee in Admin first.' : 'اعتمد رسم التوصيل من الأدمن أولاً.')
        : (language === 'en' ? 'Could not save the order; your cart is still intact.' : 'تعذر حفظ الطلب؛ بقيت السلة كما هي.'));
  } finally { submit.disabled = false; submit.textContent = label; }
}

// ===== Sidebar Close =====
function closeSidebar() { const wasOpen = $('sidebarMenu')?.classList.contains('open'); $('sidebarMenu').classList.remove('open'); $('sidebarOverlay').classList.remove('open'); if (wasOpen) setScrollLock(false); }

// ===== Bind All Events =====
function bindBuilderPageEvents() {
  $('openCartBtn')?.addEventListener('click', openCart);
  $('floatingCartBtn')?.addEventListener('click', openCart);
  $('closeCartBtn')?.addEventListener('click', closeCart);
  $('cartOverlay')?.addEventListener('click', closeCart);
  $('quoteBuilderBtn')?.addEventListener('click', () => openQuote());
  $('closeBuilderPickerBtn')?.addEventListener('click', () => modal('builderPickerModal', false));
  $('builderPickerModal')?.addEventListener('click', (event) => { if (event.target === $('builderPickerModal')) modal('builderPickerModal', false); });
  $('builderPickerSearch')?.addEventListener('input', renderBuilderPickerGrid);
  $('builderCatalogSearch')?.addEventListener('input', (event) => { state.builderCatalog.search = event.target.value; renderBuilderCatalog(); });
  $('builderCatalogCategory')?.addEventListener('change', (event) => { state.builderCatalog.category = event.target.value; renderBuilderCatalog(); });
  $('builderCatalogBrand')?.addEventListener('change', (event) => { state.builderCatalog.brand = event.target.value; renderBuilderCatalog(); });
  $('addBuilderToCartBtn')?.addEventListener('click', () => { addMultipleToCart(selectedBuilderProducts().map(p => p.id), language === 'en' ? 'Builder added to cart.' : 'تمت إضافة التجميعة إلى السلة', 'builder'); });
  $('calculateBuilderPriceBtn')?.addEventListener('click', () => { state.builderPriceVisible = true; updateBuilder(); });
  $('clearBuilderBtn')?.addEventListener('click', clearBuilderSelections);
  $('closeQuoteBtn')?.addEventListener('click', () => modal('quoteModal', false));
  $('copyQuoteBtn')?.addEventListener('click', async () => { try { await navigator.clipboard.writeText($('quoteModal').dataset.text || ''); showToast(language === 'en' ? 'Quote copied.' : 'تم نسخ عرض السعر.'); } catch { showToast(language === 'en' ? 'Copy failed.' : 'تعذر النسخ.'); } });
  $('shareQuoteBtn')?.addEventListener('click', () => { const wa = normalizeWhatsApp(state.settings.whatsappNumber || state.settings.whatsapp || '9647805700503'); if (wa) window.open(`https://wa.me/${wa}?text=${encodeURIComponent($('quoteModal').dataset.text || '')}`, '_blank', 'noopener'); });
  $('builderBackLink')?.addEventListener('click', () => { window.location.href = 'index.html'; });
}

function bindReceiptEvents() {
  $('closeOrderSuccessBtn')?.addEventListener('click', () => modal('orderSuccessModal', false));
  $('copyWhatsappMessageBtn')?.addEventListener('click', async () => {
    if (!pendingReceipt?.order?.whatsappMessage) return;
    try { await navigator.clipboard.writeText(pendingReceipt.order.whatsappMessage); showToast(language === 'en' ? 'Message copied.' : 'تم نسخ رسالة الطلب.'); }
    catch { showToast(language === 'en' ? 'Could not copy the message.' : 'تعذر نسخ رسالة الطلب.'); }
  });
  $('whatsappOrderBtn')?.addEventListener('click', () => {
    if (!pendingReceipt?.whatsappNumber) return;
    const waUrl = `https://wa.me/${pendingReceipt.whatsappNumber}?text=${encodeURIComponent(pendingReceipt.order.whatsappMessage || '')}`;
    const opened = window.open(waUrl, '_blank', 'noopener');
    if (!opened) window.location.href = waUrl;
    showToast(language === 'en' ? 'WhatsApp was opened. Sending the message is still your confirmation.' : 'فُتح واتساب؛ إرسال الرسالة يبقى تأكيدك النهائي.');
  });
}

function bindUpgradePageEvents() {
  $('addUpgradeToCartBtn')?.addEventListener('click', () => {
    const pids = Object.keys(state.upgrade).filter(k => state.upgradeIsNew[k]).map(k => state.upgrade[k]);
    addMultipleToCart(pids, language === 'en' ? 'Upgrades added to cart.' : 'تمت إضافة التجميعة إلى السلة');
  });

  $('openCartBtn')?.addEventListener('click', openCart);
  $('floatingCartBtn')?.addEventListener('click', openCart);
  $('closeCartBtn')?.addEventListener('click', closeCart);
  $('cartOverlay')?.addEventListener('click', closeCart);
  $('closeProductDetailsBtn')?.addEventListener('click', () => modal('productDetailsModal', false));
  $('closeUpgradePickerBtn')?.addEventListener('click', () => modal('upgradePickerModal', false));
  $('upgradePickerModal')?.addEventListener('click', (event) => { if (event.target === $('upgradePickerModal')) modal('upgradePickerModal', false); });
  $('upgradePickerSearch')?.addEventListener('input', renderUpgradePickerGrid);
  $('builderBackLink')?.addEventListener('click', () => { window.location.href = 'index.html'; });
  $('upgradeCatalogSearch')?.addEventListener('input', (event) => { state.upgradeCatalog.search = event.target.value; renderUpgradeResults(); });
  $('upgradeCatalogCategory')?.addEventListener('change', (event) => { state.upgradeCatalog.category = event.target.value; renderUpgradeResults(); });
  $('upgradeCatalogBrand')?.addEventListener('change', (event) => { state.upgradeCatalog.brand = event.target.value; renderUpgradeResults(); });
}

const IRAQ_ADDRESS_DATA = {
  'النجف': { 'قضاء النجف': ['مركز النجف'], 'الكوفة': ['مركز الكوفة', 'العباسية'], 'المناذرة': ['مركز المناذرة'] },
  'بغداد': { 'قضاء الرصافة': [], 'قضاء الكرخ': [] }, 'كربلاء': { 'قضاء كربلاء': [], 'الهندية': [] },
  'بابل': { 'الحلة': [], 'المحاويل': [] }, 'البصرة': { 'البصرة': [], 'الزبير': [] },
  'نينوى': { 'الموصل': [], 'تلعفر': [] }, 'الأنبار': { 'الرمادي': [], 'الفلوجة': [] },
  'ديالى': { 'بعقوبة': [], 'الخالص': [] }, 'واسط': { 'الكوت': [], 'الحي': [] },
  'ذي قار': { 'الناصرية': [], 'الشطرة': [] }, 'ميسان': { 'العمارة': [], 'المجر الكبير': [] },
  'القادسية': { 'الديوانية': [], 'الشامية': [] }, 'المثنى': { 'السماوة': [], 'الرميثة': [] },
  'صلاح الدين': { 'تكريت': [], 'سامراء': [] }, 'كركوك': { 'كركوك': [] }, 'أربيل': { 'أربيل': [] },
  'السليمانية': { 'السليمانية': [] }, 'دهوك': { 'دهوك': [] }
};
function fillSelect(select, items, placeholder) {
  if (!select) return;
  select.innerHTML = `<option value="">${placeholder}</option>` + items.map((item) => `<option value="${esc(item)}">${esc(item)}</option>`).join('');
  select.disabled = items.length === 0;
}
function bindAddressHierarchy() {
  const gov = $('orderGov'), district = $('orderDistrict'), subdistrict = $('orderSubdistrict');
  if (!gov || !district || !subdistrict) return;
  const govNames = Object.keys(IRAQ_ADDRESS_DATA);
  fillSelect(gov, govNames, language === 'en' ? 'Choose governorate...' : 'اختر المحافظة...');
  gov.addEventListener('change', () => {
    const districts = Object.keys(IRAQ_ADDRESS_DATA[gov.value] || {});
    fillSelect(district, districts, language === 'en' ? 'Choose district...' : 'اختر القضاء / الناحية...');
    fillSelect(subdistrict, [], language === 'en' ? 'Use neighborhood field...' : 'استخدم حقل الحي / المنطقة...');
  });
  district.addEventListener('change', () => fillSelect(subdistrict, IRAQ_ADDRESS_DATA[gov.value]?.[district.value] || [], language === 'en' ? 'Choose subdistrict...' : 'اختر المنطقة / الناحية...'));
}

function bindEvents() {
  // Bind the catalog controls first so the filter surface remains usable even
  // if an unrelated optional storefront widget fails during initialization.
  $('catalogSort')?.addEventListener('change', (event) => { state.filters.sort = event.target.value; syncFiltersToUrl({ push: true }); renderProducts(); });
  ['catalogMinPrice', 'catalogMaxPrice'].forEach((id) => {
    $(id)?.addEventListener('input', onCatalogPriceInput);
    $(id)?.addEventListener('change', onCatalogPriceChange);
  });
  ['catalogMinRange', 'catalogMaxRange'].forEach((id) => {
    $(id)?.addEventListener('input', previewCatalogPriceRange);
    $(id)?.addEventListener('change', commitCatalogRangeFilters);
  });
  $('catalogBrandSearch')?.addEventListener('input', (event) => { state.brandSearch = event.target.value; renderCatalogFilters(); });
  $('showMoreBrands')?.addEventListener('click', () => { state.showAllBrands = !state.showAllBrands; renderCatalogFilters(); });
  const resetCatalog = () => { clearFilters({ syncUrl: true, push: true }); };
  $('resetCatalogFilters')?.addEventListener('click', resetCatalog);
  $('resetCatalogFiltersMobile')?.addEventListener('click', resetCatalog);
  $('catalogStockOnly')?.addEventListener('change', (event) => { state.filters.inStockOnly = event.target.checked; syncFiltersToUrl({ push: true }); renderProducts(); });
  $('catalogViewGrid')?.addEventListener('click', () => { state.catalogView = 'grid'; renderProducts(); });
  $('catalogViewList')?.addEventListener('click', () => { state.catalogView = 'list'; renderProducts(); });
  $('openCatalogFilters')?.addEventListener('click', (e) => { e.preventDefault(); toggleCatalogFilters(); });
  $('closeCatalogFilters')?.addEventListener('click', () => setCatalogFiltersOpen(false));
  $('catalogFilterScrim')?.addEventListener('click', () => setCatalogFiltersOpen(false));
  $('applyCatalogFilters')?.addEventListener('click', () => {
    if (window.innerWidth <= 760) {
      setCatalogFiltersOpen(false);
    }
    const target = $('productsSection') || $('productsGrid');
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('catalogFiltersHeader')?.addEventListener('click', (event) => {
    if (event.target.closest('#closeCatalogFilters')) return;
    if (window.innerWidth > 760) {
      toggleDesktopCatalogFilter();
    }
  });
  $('catalogFiltersHeader')?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (window.innerWidth > 760) toggleDesktopCatalogFilter();
    }
  });
  window.addEventListener('resize', () => {
    if (window.innerWidth > 760 && document.body.classList.contains('catalog-filters-open')) {
      setCatalogFiltersOpen(false);
    }
  });

  // Categories are always visible — no toggle needed
  const catToggleBtn = $('viewAllCatBtn');
  if (catToggleBtn) catToggleBtn.addEventListener('click', () => { state.showCategories = !state.showCategories; renderCategories(); });
  $('viewAllProdBtn').addEventListener('click', () => clearFilters({ syncUrl: true, push: true }));
  $('clearBrandBtn').addEventListener('click', clearFilters);
  $('searchInput').addEventListener('input', (e) => {
    state.filters.search = e.target.value;
    renderSuggestions(e.target.value);
    syncFiltersToUrl({ push: false });
    renderProducts();
  });
  $('searchInput').addEventListener('change', () => {
    syncFiltersToUrl({ push: true });
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('.search-wrap')) $('searchSuggestions').classList.add('hidden'); });

  $('compareCategorySelect').addEventListener('change', () => { populateCompareProducts(); if ($('comparePickerCategory')) $('comparePickerCategory').value = $('compareCategorySelect').value; });
  $('compareBrandSelect').addEventListener('change', () => { populateCompareProducts(); if ($('comparePickerBrand')) $('comparePickerBrand').value = $('compareBrandSelect').value; });
  document.querySelectorAll('[data-compare-open]').forEach((button) => button.addEventListener('click', () => openComparePicker(button.dataset.compareOpen)));
  $('closeComparePickerBtn').addEventListener('click', () => modal('comparePickerModal', false));
  $('comparePickerModal').addEventListener('click', (event) => { if (event.target === $('comparePickerModal')) modal('comparePickerModal', false); });
  ['comparePickerSearch', 'comparePickerCategory', 'comparePickerBrand'].forEach((id) => $(id).addEventListener('input', renderComparePickerGrid));
  ['compareProd1Select', 'compareProd2Select'].forEach((id, index) => {
    $(id).addEventListener('change', () => {
      const otherId = index === 0 ? 'compareProd2Select' : 'compareProd1Select';
      if ($(id).value && $(id).value === $(otherId).value) {
        $(id).value = '';
        showToast(language === 'en' ? 'The same product cannot be selected twice.' : 'لا يمكن اختيار المنتج نفسه في المقارنة مرتين.');
      }
      updateCompareView();
    });
  });
  $('clearCompareBtn').addEventListener('click', () => {
    state.compare = ['', ''];
    $('compareCategorySelect').value = '';
    $('compareBrandSelect').value = '';
    populateCompareFilters();
  });
  $('compareNowBtn').addEventListener('click', updateCompareView);

  $('heroBuilderBtn').addEventListener('click', () => { window.location.href = 'builder.html'; });

  $('floatingCartBtn').addEventListener('click', openCart);
  $('openCartBtn').addEventListener('click', openCart);
  $('closeCartBtn').addEventListener('click', closeCart);
  $('cartOverlay').addEventListener('click', closeCart);
  $('clearCartBtn')?.addEventListener('click', openClearCartConfirm);
  $('closeClearCartBtn')?.addEventListener('click', () => modal('clearCartModal', false));
  $('cancelClearCartBtn')?.addEventListener('click', () => modal('clearCartModal', false));
  $('confirmClearCartBtn')?.addEventListener('click', clearCart);
  $('clearCartModal')?.addEventListener('click', (event) => { if (event.target === $('clearCartModal')) modal('clearCartModal', false); });
  $('checkoutBtn').addEventListener('click', openCheckout);
  $('closeCheckoutBtn').addEventListener('click', () => modal('checkoutModal', false));
  $('checkoutForm').addEventListener('submit', submitCheckout);
  $('checkoutForm').querySelectorAll('input[name="deliveryMethod"]').forEach((input) => input.addEventListener('change', () => updateCheckoutFulfilment()));
  bindAddressHierarchy();

  $('productPageBackBtn')?.addEventListener('click', () => closeProductPage());
  $('closeQuoteBtn').addEventListener('click', () => modal('quoteModal', false));
  $('closeAccountBtn').addEventListener('click', () => modal('accountModal', false));
  $('closeFavoritesBtn')?.addEventListener('click', () => modal('favoritesModal', false));
  $('closeOrderDetailsBtn')?.addEventListener('click', () => modal('orderDetailsModal', false));
  $('closeAvailabilityBtn').addEventListener('click', () => modal('availabilityModal', false));

  $('availabilityForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const alerts = JSON.parse(localStorage.getItem(ALERTS_KEY) || '[]');
    alerts.push({ productId: state.availabilityProductId, contact: $('availabilityContact').value.trim(), createdAt: Date.now() });
    localStorage.setItem(ALERTS_KEY, JSON.stringify(alerts));
    modal('availabilityModal', false);
    showToast(language === 'en' ? 'The alert request was saved on this device. Sending needs an enabled service.' : 'تم حفظ طلب التنبيه على جهازك. الإرسال يحتاج خدمة مفعّلة.');
  });

  $('mobileMenuBtn').addEventListener('click', () => { const wasOpen = $('sidebarMenu').classList.contains('open'); $('sidebarMenu').classList.add('open'); $('sidebarOverlay').classList.add('open'); if (!wasOpen) setScrollLock(true); });
  $('closeSidebarBtn').addEventListener('click', closeSidebar);
  $('sidebarOverlay').addEventListener('click', closeSidebar);

  $('accountBtn').addEventListener('click', () => { renderAccount('account'); modal('accountModal', true); });
  $('favBtn').addEventListener('click', () => { renderFavorites(); modal('favoritesModal', true); });

  $('chatbotFab').addEventListener('click', openChat);
  $('closeChatBtn').addEventListener('click', closeChat);
  $('sendChatBtn').addEventListener('click', handleChat);
  $('chatInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') handleChat(); });
  $('chatQuickReplies').querySelectorAll('[data-chat]').forEach((btn) => btn.addEventListener('click', () => { $('chatInput').value = btn.dataset.chat; handleChat(); }));

  $('addBuilderToCartBtn')?.addEventListener('click', () => { addMultipleToCart(selectedBuilderProducts().map(p => p.id), language === 'en' ? 'Builder added to cart.' : 'تمت إضافة التجميعة إلى السلة'); });
  $('quoteBuilderBtn')?.addEventListener('click', () => openQuote());
  $('copyQuoteBtn')?.addEventListener('click', async () => { try { await navigator.clipboard.writeText($('quoteModal').dataset.text || ''); showToast(t('copyQuote')); } catch { showToast(language === 'en' ? 'Copy failed.' : 'تعذر النسخ.'); } });
  $('shareQuoteBtn')?.addEventListener('click', () => { const wa = normalizeWhatsApp(state.settings.whatsappNumber || state.settings.whatsapp || '9647805700503'); if (wa) window.open(`https://wa.me/${wa}?text=${encodeURIComponent($('quoteModal').dataset.text || '')}`, '_blank', 'noopener'); });

  $('toggleBrandsBtn').addEventListener('click', () => { state.showBrands = !state.showBrands; renderBrands(); });

  // viewFullBuildBtn — scroll to builder
  const vfbBtn = $('viewFullBuildBtn');
  if (vfbBtn) vfbBtn.addEventListener('click', () => { window.location.href = 'builder.html'; });

  renderSidebarAll();
}

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  if (document.body.classList.contains('catalog-filters-open')) { setCatalogFiltersOpen(false); return; }
  if ($('productPage') && !$('productPage').classList.contains('hidden')) { closeProductPage(); return; }
  const openModal = document.querySelector('.modal-overlay.open');
  if (openModal?.id === 'productDetailsModal') modal('productDetailsModal', false);
});

// ===== Firebase Listeners =====
const categoriesRef = ref(db, 'categories');
const catalogVersionRef = ref(db, 'catalogVersion');
let lastCatalogVersion = null;
let catalogVersionObserved = false;
let catalogRefreshTimer = null;
let loadedAppVersion = null;

function schedulePublicCatalogReload() {
  if (catalogRefreshTimer) clearTimeout(catalogRefreshTimer);
  catalogRefreshTimer = setTimeout(() => loadPublicCatalog(), 180);
}

function checkoutOrOrderIsOpen() {
  return ['checkoutModal', 'orderSuccessModal'].some((id) => $(id)?.classList.contains('open'));
}

async function checkForSafeAppUpdate() {
  try {
    const response = await fetch('version.json', { cache: 'no-store' });
    const next = response.ok ? String((await response.json())?.version || '') : '';
    if (!next) return;
    if (loadedAppVersion && next !== loadedAppVersion && !state.cart.length && !checkoutOrOrderIsOpen()) {
      window.location.reload();
      return;
    }
    loadedAppVersion = next;
  } catch { /* A missed update check must never interrupt shopping. */ }
}

onValue(catalogVersionRef, (snapshot) => {
  const next = snapshot.val();
  if (catalogVersionObserved && next !== lastCatalogVersion) loadPublicCatalog({ force: true });
  lastCatalogVersion = next;
  catalogVersionObserved = true;
});
checkForSafeAppUpdate();
window.setInterval(checkForSafeAppUpdate, 5 * 60 * 1000);
console.log('CATEGORY_DEBUG', {
  firebaseProjectId: firebaseConfig.projectId,
  databaseHost: new URL(firebaseConfig.databaseURL).hostname,
  appName: app.name,
  firebaseAppCount: getApps().length,
  categoriesRefPath: categoriesRef.toString().split('/').slice(-1)[0] || 'categories',
});
onValue(categoriesRef, (snapshot) => {
  let allCategories = [];
  try {
    const rawValue = snapshot.val();
    if (snapshot.exists() && rawValue && typeof rawValue === 'object') {
      Object.entries(rawValue).forEach(([id, value]) => allCategories.push(normalizeCategoryRecord(id, value)));
    }
    const enabledCategories = allCategories.filter((cat) => cat.enabled !== false && cat.isHidden !== true);
    const hiddenIds = new Set(allCategories
      .filter((cat) => cat.isHidden === true || cat.enabled === false)
      .map((cat) => String(cat.id)));
    state.categories = allCategories.filter((cat) => {
      if (cat.isHidden === true || cat.enabled === false || /^[-_]?test/i.test(`${cat.id} ${cat.name || ''}`)) return false;
      const parentId = categoryParentId(cat);
      return !parentId || !hiddenIds.has(parentId);
    });
    const topLevelCategories = state.categories.filter((cat) => categoryIsTopLevel(cat, state.categories));
    const childCategories = state.categories.filter((cat) => !!categoryParentId(cat));
    state.categoryLoad = 'loaded';
    console.log('CATEGORY_LOAD', {
      count: allCategories.length,
      topLevel: topLevelCategories.length,
    });
    console.log('CATEGORY_DEBUG', {
      firebaseProjectId: firebaseConfig.projectId,
      databaseHost: new URL(firebaseConfig.databaseURL).hostname,
      categoriesRefPath: 'categories',
      snapshotExists: snapshot.exists(),
      rawType: snapshot.val() === null ? 'null' : Array.isArray(snapshot.val()) ? 'array' : typeof snapshot.val(),
      rawCount: allCategories.length,
      enabledCount: enabledCategories.length,
      topLevelCount: topLevelCategories.length,
      childCount: childCategories.length,
      renderedCount: topLevelCategories.length,
      errorCode: null,
      errorMessage: null,
    });
    renderCategories();
    renderBuilder();
    renderUpgrade();
    populateCompareFilters();
  } catch (error) {
    state.categories = [];
    state.categoryLoad = 'error';
    console.error('CATEGORY_LOAD_ERROR', {
      name: error?.name || 'Error',
      message: error?.message || String(error),
      stack: error?.stack || null,
      count: allCategories.length,
      topLevel: 0,
    });
  } finally {
    if (state.categoryLoad === 'loading') state.categoryLoad = 'error';
    renderCategories();
  }
}, (error) => {
  state.categories = [];
  state.categoryLoad = 'error';
  console.error('CATEGORY_DEBUG', {
    firebaseProjectId: firebaseConfig.projectId,
    databaseHost: new URL(firebaseConfig.databaseURL).hostname,
    categoriesRefPath: 'categories',
    snapshotExists: false,
    rawType: null,
    rawCount: 0,
    enabledCount: 0,
    topLevelCount: 0,
    childCount: 0,
    renderedCount: 0,
    errorCode: error?.code || null,
    errorMessage: error?.message || String(error),
  });
  renderCategories();
});

let catalogLoadPromise = null;

function loadPublicCatalog({ force = false } = {}) {
  // The public catalog must not wait for Firebase Auth. Auth is only needed
  // for account state and optional private pricing after the public catalog
  // is visible.
  if (catalogLoadPromise) return catalogLoadPromise;
  if (state.productsLoaded && !force) return Promise.resolve();

  const requestPromise = (async () => {
    state.catalogLoad = 'loading';
    renderProducts();
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 15000);
    try {
      const headers = {};
      if (authUser) headers.Authorization = `Bearer ${await authUser.getIdToken()}`;
      const response = await fetch(`${BACKEND_URL}/api/store/catalog`, { headers, signal: controller.signal });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) throw new Error(data.error || 'CATALOG_LOOKUP_FAILED');
      state.products = Object.entries(data.products || {}).map(([id, product]) => ({ id, ...product }));
      if (data.categories && typeof data.categories === 'object') {
        state.categories = Object.entries(data.categories).map(([id, value]) => ({ id, ...(value || {}) })).filter((category) => category.enabled !== false && category.isHidden !== true);
        state.categoryLoad = 'loaded';
      }
      state.productsLoaded = true;
      window.__SPIDER_PRODUCTS_LOADED__ = true;
      state.catalogLoad = 'loaded';
      applySettings(data.settings || {});
      renderCategories(); renderProducts(); renderBrands(); renderBuilder(); renderUpgrade(); populateCompareFilters(); renderCart(); renderAccount();
      if ($('searchInput')) renderSuggestions($('searchInput').value);
      if (state.pendingProductId) {
        openProductDetails(state.pendingProductId, { pushHistory: false });
      } else if (activeProductDetailsId && isProductDetailOpen()) {
        openProductDetails(activeProductDetailsId, { pushHistory: false });
      }
      syncSeoMetadata();
    } catch (error) {
      console.warn('Worker catalog fetch failed, attempting Firebase RTDB direct fallback...', error);
      try {
        const [productsSnap, categoriesSnap, settingsSnap] = await Promise.all([
          get(ref(db, 'products')),
          get(ref(db, 'categories')),
          get(ref(db, 'settings'))
        ]);
        if (productsSnap.exists()) {
          const rawProducts = productsSnap.val() || {};
          state.products = Object.entries(rawProducts)
            .filter(([, product]) => product && product.status === 'published' && product.isHidden !== true)
            .map(([id, product]) => ({
              id,
              ...product,
              priceVisible: product.priceVisible !== false,
              customerPrice: Number(product.price || 0)
            }));
          if (categoriesSnap.exists()) {
            const rawCat = categoriesSnap.val() || {};
            state.categories = Object.entries(rawCat)
              .map(([id, value]) => ({ id, ...(value || {}) }))
              .filter((category) => category.enabled !== false && category.isHidden !== true);
            state.categoryLoad = 'loaded';
          }
          if (settingsSnap.exists()) applySettings(settingsSnap.val() || {});
          state.productsLoaded = true;
      window.__SPIDER_PRODUCTS_LOADED__ = true;
          state.catalogLoad = 'loaded';
          renderCategories(); renderProducts(); renderBrands(); renderBuilder(); renderUpgrade(); populateCompareFilters(); renderCart(); renderAccount();
          if ($('searchInput')) renderSuggestions($('searchInput').value);
          if (state.pendingProductId) {
            openProductDetails(state.pendingProductId, { pushHistory: false });
          } else if (activeProductDetailsId && isProductDetailOpen()) {
            openProductDetails(activeProductDetailsId, { pushHistory: false });
          }
          syncSeoMetadata();
          return;
        }
      } catch (fallbackError) {
        console.error('Firebase RTDB fallback also failed:', fallbackError);
      }
      state.productsLoaded = false;
      state.catalogLoad = 'error';
      console.error('PUBLIC_CATALOG_LOAD_FAILED', {
        code: error?.name === 'AbortError' ? 'CATALOG_TIMEOUT' : (error?.message || 'CATALOG_LOOKUP_FAILED')
      });
      renderProducts();
    } finally {
      window.clearTimeout(timeoutId);
    }
  })();

  const wrappedPromise = requestPromise.finally(() => {
    if (catalogLoadPromise === wrappedPromise) catalogLoadPromise = null;
  });
  catalogLoadPromise = wrappedPromise;
  return wrappedPromise;
}

onAuthStateChanged(auth, async (user) => {
  authUser = user;
  state.accountProfile = user ? normalizeAccountProfile(user, { pricing_tier: 'public', accountType: 'public' }) : null;
  state.privatePrices = {};
  updateAccountGreeting();
  if (user) {
    try { await loadAccountProfile(user); } catch (error) { console.error('Account profile load failed', { code: error?.code || 'PROFILE_LOAD_FAILED' }); }
  } else state.accountOrders = [];
  await loadPublicCatalog({ force: Boolean(user) });
  updateAccountGreeting();
  if (user) user.getIdToken().then((token) => fetch(`${BACKEND_URL}/api/store/prices`, { headers: { Authorization: `Bearer ${token}` } })).then((response) => response.ok ? response.json() : null).then((data) => { if (data?.prices) { const tier = data.pricing_tier || data.accountType || 'public'; state.accountProfile = { ...state.accountProfile, pricing_tier: tier, accountType: tier }; state.privatePrices = data.prices; renderProducts(); renderCart(); renderAccount(); } }).catch(() => {});
  loadFavorites();
  updateFavoriteBadge();
  renderProducts();
  renderAccount();
});

// ===== Init =====
// Start the public catalog before optional UI hydration so a non-critical
// storefront widget cannot leave customers on the initial skeleton forever.
void loadPublicCatalog();
bindAppearanceEvents();
bindReceiptEvents();
readCart();
readBuilder();
readUpgrade();
restoreFiltersFromUrl();
loadFavorites();
try {
  if (document.body.dataset.page === 'builder') bindBuilderPageEvents();
  else if (document.body.dataset.page === 'upgrade') bindUpgradePageEvents();
  else bindEvents();
} catch (error) {
  // An optional storefront control must never prevent catalog loading.
  console.error('STOREFRONT_INIT_NON_BLOCKING_ERROR', { message: error?.message || String(error) });
}
updateFavoriteBadge();
renderCart();
renderAccount();
// Render the independent builder/upgrade surfaces immediately as well as
// after Firebase updates, so the page never opens as an empty shell.
renderBuilder();
localizeDom();

// If the URL targets a specific product, immediately hide the homepage and
// show the product-page shell with a skeleton so the user never sees the
// homepage grid flash before the catalog loads.
if (state.pendingProductId && hasProductPageView()) {
  $('homeSections').classList.add('hidden');
  const _ppEl = $('productPage');
  _ppEl.classList.remove('hidden');
  const _bl = $('productPageBackLabel');
  if (_bl) _bl.textContent = language === 'en' ? 'Back to products' : 'رجوع للمنتجات';
  $('productPageBody').innerHTML = `<div class="product-detail" aria-busy="true"><div class="product-skeleton" style="min-height:460px;border-radius:16px"></div><div style="display:flex;flex-direction:column;gap:14px;padding-top:8px"><div class="product-skeleton" style="height:28px;border-radius:8px;max-width:420px"></div><div class="product-skeleton" style="height:18px;border-radius:8px;max-width:200px"></div><div class="product-skeleton" style="height:36px;border-radius:8px;max-width:160px"></div><div class="product-skeleton" style="height:14px;border-radius:8px"></div><div class="product-skeleton" style="height:14px;border-radius:8px;max-width:80%"></div><div class="product-skeleton" style="height:44px;border-radius:999px;max-width:200px;margin-top:8px"></div></div></div>`;
}

window.addEventListener('popstate', () => {
  if (isCatalogFiltersOpen && window.innerWidth <= 760) {
    setCatalogFiltersOpen(false);
  }
  restoreFiltersFromUrl();
  state.categoryPanelId = topLevelCategoryId(state.filters.category);
  renderCategories();
  renderProducts();
  const urlProductId = new URLSearchParams(location.search).get('product') || new URLSearchParams(location.search).get('id');
  if (urlProductId) {
    openProductDetails(urlProductId, { pushHistory: false });
  } else if (isProductDetailOpen()) {
    if ($('productPage') && !$('productPage').classList.contains('hidden')) closeProductPage({ updateHistory: false });
    else modal('productDetailsModal', false);
  }
  syncSeoMetadata();
});

