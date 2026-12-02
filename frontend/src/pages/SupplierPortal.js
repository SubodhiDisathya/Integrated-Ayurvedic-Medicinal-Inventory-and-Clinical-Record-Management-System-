import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { collection, doc, onSnapshot, query, serverTimestamp, updateDoc, where } from 'firebase/firestore';
import { auth, db } from '../firebase/firebase';
import logoTop from '../assets/logo-top.png';
import bannerHero from '../assets/supplier-hero.png';
import cornerLeaves from '../assets/corner-leaves.png';
import RoleTopbar from '../components/RoleTopbar';
import './SupplierPortal.css';

const formatDate = (value) => {
  if (!value) return '—';
  const date = typeof value.toDate === 'function' ? value.toDate() : new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toISOString().slice(0, 10);
};

const getRequestStatus = (status = '') => {
  const normalized = String(status).toLowerCase();
  if (['delivered', 'completed', 'සම්පූර්ණයි', 'ලැබී ඇත'].includes(normalized)) {
    return { label: 'සම්පූර්ණයි', className: 'completed' };
  }
  if (normalized === 'delivery_verified') {
    return { label: 'Admin භාරගත් බව තහවුරු කළා', className: 'approved' };
  }
  if (normalized === 'delivery_reported') {
    return { label: 'භාරදීම Admin පරීක්ෂාවේ', className: 'approved' };
  }
  if (['approved', 'accepted', 'අනුමතයි'].includes(normalized)) {
    return { label: 'අනුමතයි', className: 'approved' };
  }
  return { label: 'පොරොත්තුවෙන්', className: 'pending' };
};

const getTodayDateValue = () => {
  const today = new Date();
  const month = String(today.getMonth() + 1).padStart(2, '0');
  const day = String(today.getDate()).padStart(2, '0');
  return `${today.getFullYear()}-${month}-${day}`;
};

const normalizeIngredientName = (name) =>
  String(name || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase();

const getRequestedIngredients = (request) => {
  const requestIngredients = Array.isArray(request.ingredients)
    ? request.ingredients.filter((ingredient) => ingredient?.name)
    : [];

  if (request.requestType === 'ingredient') {
    const ingredient = requestIngredients[0];
    const name = ingredient?.name || request.ingredientNames?.[0] || request.ingredientName || request.itemName;
    return name ? [{
      name,
      requestedQuantity: request.quantity ?? ingredient?.quantity ?? null,
      unit: request.unit || ingredient?.unit || ''
    }] : [];
  }

  if (requestIngredients.length > 0) {
    return requestIngredients.map((ingredient) => ({
      name: ingredient.name,
      requestedQuantity: ingredient.quantity ?? null,
      unit: ingredient.unit || ''
    }));
  }

  return (request.ingredientNames || []).map((name) => ({
    name,
    requestedQuantity: null,
    unit: ''
  }));
};

export default function SupplierPortal() {
  const navigate = useNavigate();
  const [supplier, setSupplier] = useState(null);
  const [requests, setRequests] = useState([]);
  const [activeSection, setActiveSection] = useState('dashboard');
  const [error, setError] = useState('');
  const [responseRequestId, setResponseRequestId] = useState('');
  const [expandedAdminAmountsRequestId, setExpandedAdminAmountsRequestId] = useState('');
  const [responseIngredients, setResponseIngredients] = useState([]);
  const [proposedDeliveryDate, setProposedDeliveryDate] = useState('');
  const [supplierNote, setSupplierNote] = useState('');
  const [savingResponseId, setSavingResponseId] = useState('');
  const [deliveryRequestId, setDeliveryRequestId] = useState('');
  const [deliveryIngredients, setDeliveryIngredients] = useState([]);
  const [deliveryDate, setDeliveryDate] = useState('');
  const [deliveryNote, setDeliveryNote] = useState('');
  const [savingDeliveryId, setSavingDeliveryId] = useState('');
  const [deliverySuccessMessage, setDeliverySuccessMessage] = useState('');

  useEffect(() => {
    let unsubscribeSupplier;
    let unsubscribeRequests;

    const unsubscribeAuth = onAuthStateChanged(auth, (user) => {
      if (!user) {
        unsubscribeSupplier?.();
        unsubscribeSupplier = undefined;
        unsubscribeRequests?.();
        unsubscribeRequests = undefined;
        setSupplier(null);
        setRequests([]);
        navigate('/login', { replace: true });
        return;
      }

      unsubscribeSupplier?.();
      unsubscribeSupplier = undefined;
      unsubscribeRequests?.();
      unsubscribeRequests = undefined;
      setSupplier(null);
      setRequests([]);
      setError('');

      unsubscribeSupplier = onSnapshot(
        doc(db, 'users', user.uid),
        (snapshot) => {
          if (!snapshot.exists() || snapshot.data().role !== 'supplier') {
            unsubscribeRequests?.();
            unsubscribeRequests = undefined;
            setSupplier(null);
            setRequests([]);
            navigate('/login', { replace: true });
            return;
          }
          setSupplier({
            uid: user.uid,
            email: user.email || '',
            ...snapshot.data()
          });
          if (!unsubscribeRequests) {
            unsubscribeRequests = onSnapshot(
              query(collection(db, 'supplier_requests'), where('supplierId', '==', user.uid)),
              (requestSnapshot) => {
                setRequests(requestSnapshot.docs.map((requestDoc) => ({
                  id: requestDoc.id,
                  ...requestDoc.data()
                })));
              },
              (snapshotError) => {
                console.error('Error fetching supplier requests:', snapshotError);
                setError('ඇණවුම් තොරතුරු ලබාගත නොහැක.');
              }
            );
          }
        },
        (snapshotError) => {
          console.error('Error fetching supplier profile:', snapshotError);
          setError('සැපයුම්කරුගේ ගිණුම් තොරතුරු ලබාගත නොහැක.');
        }
      );

    });

    return () => {
      unsubscribeAuth();
      unsubscribeSupplier?.();
      unsubscribeRequests?.();
    };
  }, [navigate]);

  const pendingCount = requests.filter((request) =>
    ['pending', 'approved'].includes(getRequestStatus(request.status).className) &&
    !request.supplierResponse
  ).length;
  const completedCount = requests.filter((request) =>
    getRequestStatus(request.status).className === 'completed'
  ).length;
  const showQuantityColumn = requests.some((request) => request.quantity != null);

  const goToSection = (section) => {
    setActiveSection(section);
    document.getElementById(section)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleLogout = async () => {
    try {
      await signOut(auth);
      navigate('/login', { replace: true });
    } catch (logoutError) {
      console.error('Error signing out supplier:', logoutError);
      setError('පිටවීමේදී දෝෂයක් ඇති විය. නැවත උත්සාහ කරන්න.');
    }
  };

  const openSupplierResponse = (request) => {
    const requestedIngredients = getRequestedIngredients(request);
    const savedIngredients = request.supplierResponse?.ingredients || [];
    const adminEstimateIngredients = request.productionEstimate?.ingredientAmounts || [];
    setResponseRequestId(request.id);
    setResponseIngredients(requestedIngredients.map((ingredient) => {
      const savedIngredient = savedIngredients.find((saved) => saved.name === ingredient.name);
      const adminEstimateIngredient = adminEstimateIngredients.find((estimated) =>
        normalizeIngredientName(estimated.name) === normalizeIngredientName(ingredient.name)
      );
      return {
        ...ingredient,
        adminEstimateQuantity: adminEstimateIngredient?.quantity ?? null,
        adminEstimateUnit: adminEstimateIngredient?.unit || ingredient.unit || '',
        availableQuantity: savedIngredient?.quantity == null ? '' : String(savedIngredient.quantity)
      };
    }));
    const requestedDate = request.supplierResponse?.proposedDeliveryDate || formatDate(request.expectedDate);
    setProposedDeliveryDate(
      requestedDate !== '—' && requestedDate >= getTodayDateValue()
        ? requestedDate
        : getTodayDateValue()
    );
    setSupplierNote(request.supplierResponse?.note || '');
    setError('');
  };

  const openDeliveryReport = (request) => {
    const requestedIngredients = getRequestedIngredients(request);
    const savedDeliveryIngredients = request.deliveryReport?.ingredients || [];
    const offeredIngredients = request.supplierResponse?.ingredients || [];
    setDeliveryRequestId(request.id);
    setDeliveryIngredients(requestedIngredients.map((ingredient) => {
      const saved = savedDeliveryIngredients.find((item) =>
        normalizeIngredientName(item.name) === normalizeIngredientName(ingredient.name)
      );
      const offered = offeredIngredients.find((item) =>
        normalizeIngredientName(item.name) === normalizeIngredientName(ingredient.name)
      );
      return {
        name: ingredient.name,
        unit: ingredient.unit || offered?.unit || '',
        quantity: String(saved?.quantity ?? offered?.quantity ?? '')
      };
    }));
    setDeliveryDate(request.deliveryReport?.deliveredDate || getTodayDateValue());
    setDeliveryNote(request.deliveryReport?.note || '');
    setDeliverySuccessMessage('');
    setError('');
  };

  const handleDeliveryReportSubmit = async (event, request) => {
    event.preventDefault();
    if (deliveryIngredients.length === 0) {
      setError('භාරදුන් අමුද්‍රව්‍ය විස්තර නොමැත. පරිපාලක අමතන්න.');
      return;
    }
    if (!deliveryDate) {
      setError('භාරදුන් දිනය තෝරන්න.');
      return;
    }

    const invalidQuantity = deliveryIngredients.some((ingredient) =>
      String(ingredient.quantity).trim() === '' ||
      !Number.isFinite(Number(ingredient.quantity)) ||
      Number(ingredient.quantity) < 0
    );
    if (invalidQuantity || !deliveryIngredients.some((ingredient) => Number(ingredient.quantity) > 0)) {
      setError('භාරදුන් ප්‍රමාණ නිවැරදිව ඇතුළත් කරන්න. අවම වශයෙන් එක් ප්‍රමාණයක් 0 ට වැඩි විය යුතුය.');
      return;
    }

    setSavingDeliveryId(request.id);
    setError('');
    setDeliverySuccessMessage('');
    try {
      await updateDoc(doc(db, 'supplier_requests', request.id), {
        deliveryReport: {
          ingredients: deliveryIngredients.map((ingredient) => ({
            name: ingredient.name,
            quantity: Number(ingredient.quantity),
            unit: ingredient.unit || ''
          })),
          deliveredDate: deliveryDate,
          note: deliveryNote.trim(),
          reportedAt: serverTimestamp()
        },
        status: 'delivery_reported',
        updatedAt: serverTimestamp()
      });
      setDeliveryRequestId('');
      setDeliverySuccessMessage('භාරදුන් ප්‍රමාණ Admin වෙත යවා ඇත.');
    } catch (deliveryError) {
      console.error('Error reporting delivered ingredients:', deliveryError);
      setError('භාරදුන් අමුද්‍රව්‍ය පිළිබඳ දැනුම්දීම යැවීමට නොහැකි විය. නැවත උත්සාහ කරන්න.');
    } finally {
      setSavingDeliveryId('');
    }
  };

  const handleSupplierResponseSubmit = async (event, request) => {
    event.preventDefault();
    if (responseIngredients.length === 0) {
      setError('මෙම ඉල්ලීමට අමුද්‍රව්‍ය විස්තර නොමැත. පරිපාලක අමතන්න.');
      return;
    }
    if (!proposedDeliveryDate) {
      setError('සැපයිය හැකි දිනය තෝරන්න.');
      return;
    }

    const hasInvalidQuantity = responseIngredients.some((ingredient) =>
      String(ingredient.availableQuantity).trim() === '' ||
      !Number.isFinite(Number(ingredient.availableQuantity)) ||
      Number(ingredient.availableQuantity) < 0
    );
    if (hasInvalidQuantity) {
      setError('සෑම අමුද්‍රව්‍යයකටම සැපයිය හැකි ප්‍රමාණය ඇතුළත් කරන්න. ලබාදිය නොහැකි නම් 0 ඇතුළත් කරන්න.');
      return;
    }

    setSavingResponseId(request.id);
    setError('');
    try {
      await updateDoc(doc(db, 'supplier_requests', request.id), {
        supplierResponse: {
          ingredients: responseIngredients.map((ingredient) => ({
            name: ingredient.name,
            quantity: Number(ingredient.availableQuantity),
            unit: ingredient.unit || ''
          })),
          proposedDeliveryDate,
          note: supplierNote.trim(),
          respondedAt: serverTimestamp()
        },
        updatedAt: serverTimestamp()
      });
      setResponseRequestId('');
    } catch (responseError) {
      console.error('Error sending supplier availability response:', responseError);
      setError('ඔබගේ ප්‍රතිචාරය පරිපාලක වෙත යැවීමට නොහැකි විය. නැවත උත්සාහ කරන්න.');
    } finally {
      setSavingResponseId('');
    }
  };

  const supplierName = supplier?.companyName || supplier?.name || 'සැපයුම්කරු';

  return (
    <div className="supplier-portal">
      <aside className="supplier-sidebar">
        <div className="supplier-brand">
          <div className="supplier-brand-logo">
            <img src={logoTop} alt="" />
          </div>
          <h1>ආයුර්වේද ඖෂධාලය</h1>
          <p>බාහිර සැපයුම්කරු පෝර්ටලය</p>
          <span>SUPPLIER PORTAL</span>
        </div>

        <nav className="supplier-nav" aria-label="සැපයුම්කරු මෙනුව">
          <button
            type="button"
            className={activeSection === 'dashboard' ? 'active' : ''}
            onClick={() => goToSection('dashboard')}
          >
            <i className="bi bi-house-door-fill" /> මුල් පිටුව
          </button>
          <button
            type="button"
            className={activeSection === 'requests' ? 'active' : ''}
            onClick={() => goToSection('requests')}
          >
            <i className="bi bi-clipboard2-check" /> ඉල්ලීම් ලැයිස්තුව
          </button>
          <button
            type="button"
            className={activeSection === 'supplier-details' ? 'active' : ''}
            onClick={() => goToSection('supplier-details')}
          >
            <i className="bi bi-person-vcard" /> සැපයුම්කරු තොරතුරු
          </button>
        </nav>

        <button type="button" className="supplier-logout-button" onClick={handleLogout}>
          <i className="bi bi-box-arrow-left" /> ඉවත් වීම
        </button>

        <img className="supplier-sidebar-leaves" src={cornerLeaves} alt="" />
      </aside>

      <main className="supplier-main">
        <RoleTopbar roleLabel={supplierName} notificationCount={pendingCount} />

        <div className="supplier-content" id="dashboard">
          {error && <div className="supplier-error" role="alert">{error}</div>}
          {deliverySuccessMessage && (
            <div role="status" style={{ marginBottom: '12px', padding: '10px 12px', borderRadius: '8px', background: '#ecfdf3', color: '#166534' }}>
              {deliverySuccessMessage}
            </div>
          )}

          <section className="supplier-hero" style={{ backgroundImage: `url(${bannerHero})` }}>
            <div className="supplier-hero-copy">
              <h2>සැපයුම්කරු පුවරුව</h2>
              <p>ඔබගේ සැපයුම් සහ ඇණවුම් මෙතැනින් කළමනාකරණය කරන්න.</p>
            </div>
          </section>

          <section className="supplier-stat-grid" aria-label="සැපයුම් සාරාංශය">
            <article className="supplier-stat-card">
              <span className="supplier-stat-icon green"><i className="bi bi-clipboard2-check" /></span>
              <div><span>මුළු ඉල්ලීම්</span><strong>{requests.length}</strong></div>
              <i className="bi bi-chevron-right supplier-stat-arrow" />
            </article>
            <article className="supplier-stat-card">
              <span className="supplier-stat-icon amber"><i className="bi bi-clock-history" /></span>
              <div><span>නව ඉල්ලීම්</span><strong>{pendingCount}</strong></div>
              <i className="bi bi-chevron-right supplier-stat-arrow" />
            </article>
            <article className="supplier-stat-card">
              <span className="supplier-stat-icon mint"><i className="bi bi-check-circle-fill" /></span>
              <div><span>සම්පූර්ණ කළ ඉල්ලීම්</span><strong>{completedCount}</strong></div>
              <i className="bi bi-chevron-right supplier-stat-arrow" />
            </article>
          </section>

          <div className="supplier-dashboard-grid">
            <section className="supplier-panel supplier-requests-panel" id="requests">
              <div className="supplier-panel-heading">
                <h2><span />මෑතකාලීන ඉල්ලීම්</h2>
                <span className="supplier-live-label"><i className="bi bi-broadcast" /> සජීවී යාවත්කාලීන</span>
              </div>
              <div className="supplier-table-wrap">
                <table className="supplier-request-table">
                  <colgroup>
                    <col style={{ width: showQuantityColumn ? '160px' : '170px' }} />
                    <col style={{ width: showQuantityColumn ? '160px' : '170px' }} />
                    {showQuantityColumn && <col style={{ width: '160px' }} />}
                    <col style={{ width: showQuantityColumn ? '160px' : '170px' }} />
                    <col style={{ width: '320px' }} />
                  </colgroup>
                  <thead>
                    <tr>
                      <th>ඉල්ලීම් අංකය</th>
                      <th>අමුද්‍රව්‍ය</th>
                      {showQuantityColumn && <th>ඉල්ලූ ප්‍රමාණය</th>}
                      <th>අපේක්ෂිත දිනය</th>
                      <th>තත්ත්වය</th>
                    </tr>
                  </thead>
                  <tbody>
                    {requests.length ? requests.map((request) => {
                      const status = getRequestStatus(request.status);
                      const requestedIngredients = getRequestedIngredients(request);
                      const adminProvidedIngredients = request.productionEstimate?.ingredientAmounts || [];
                      const supplierResponse = request.supplierResponse;
                      return (
                        <React.Fragment key={request.id}>
                          <tr>
                            <td>{request.requestNumber || request.code || request.id}</td>
                            <td>
                              <div>{requestedIngredients.length
                                ? requestedIngredients.map((ingredient) => ingredient.name).join(', ')
                                : request.ingredientName || request.ingredient || request.itemName || '—'}</div>
                              {adminProvidedIngredients.length > 0 && (
                                <button
                                  type="button"
                                  aria-expanded={expandedAdminAmountsRequestId === request.id}
                                  onClick={() => setExpandedAdminAmountsRequestId((current) =>
                                    current === request.id ? '' : request.id
                                  )}
                                  style={{ marginTop: '6px', border: 0, background: 'transparent', color: '#075b3b', cursor: 'pointer', padding: 0, textAlign: 'left' }}
                                >
                                  {expandedAdminAmountsRequestId === request.id
                                    ? 'Admin දුන් අමුද්‍රව්‍ය ප්‍රමාණ සඟවන්න'
                                    : 'Admin දුන් අමුද්‍රව්‍ය ප්‍රමාණ බලන්න'}
                                </button>
                              )}
                            </td>
                            {showQuantityColumn && (
                              <td>{request.quantity != null ? `${request.quantity} ${request.unit || ''}` : '—'}</td>
                            )}
                            <td>{formatDate(request.expectedDate || request.deliveryDate)}</td>
                            <td>
                              <span className={`supplier-status ${status.className}`}>{status.label}</span>
                              {supplierResponse ? (
                                <div className="supplier-response-details-content">
                                    <small style={{ display: 'block', color: '#28743a' }}>
                                      ඔබ දන්වා ඇති සැපයිය හැකි ප්‍රමාණ:
                                    </small>
                                    <ul style={{ margin: '4px 0 0', paddingLeft: '16px', color: '#28743a' }}>
                                      {(supplierResponse.ingredients || []).map((ingredient, index) => (
                                        <li key={`${ingredient.name}-${index}`}>
                                          {ingredient.name}: {ingredient.quantity} {ingredient.unit || ''}
                                        </li>
                                      ))}
                                    </ul>
                                    {supplierResponse.note && (
                                      <small style={{ display: 'block', marginTop: '4px', color: '#64748b' }}>
                                        සටහන: {supplierResponse.note}
                                      </small>
                                    )}
                                    {request.deliveryVerification ? (
                                      <div style={{ marginTop: '7px', color: '#166534', fontSize: '12px' }}>
                                        <strong>Admin භාරගත් ප්‍රමාණ තහවුරු කර ඇත · {formatDate(request.deliveryVerification.verifiedAt)}</strong>
                                        <ul style={{ margin: '4px 0 0', paddingLeft: '18px' }}>
                                          {request.deliveryVerification.ingredients?.map((ingredient, index) => (
                                            <li key={`${ingredient.name}-${index}`}>
                                              {ingredient.name}: {ingredient.quantity} {ingredient.unit || ''}
                                            </li>
                                          ))}
                                        </ul>
                                      </div>
                                    ) : (
                                      <>
                                        {request.deliveryReport && (
                                          <small style={{ display: 'block', marginTop: '7px', color: '#9a3412' }}>
                                            භාරදුන් විස්තර Admin පරීක්ෂා කරමින් සිටී · {formatDate(request.deliveryReport.deliveredDate)}
                                          </small>
                                        )}
                                        <button
                                          type="button"
                                          onClick={() => openDeliveryReport(request)}
                                          disabled={savingDeliveryId === request.id}
                                          style={{ display: 'block', marginTop: '6px', border: 0, background: 'transparent', color: '#075b3b', cursor: 'pointer', padding: 0 }}
                                        >
                                          {request.deliveryReport
                                            ? 'භාරදුන් විස්තර වෙනස් කරන්න'
                                            : 'අමුද්‍රව්‍ය භාරදුන් බව Adminට දැනුම්දෙන්න'}
                                        </button>
                                      </>
                                    )}
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => openSupplierResponse(request)}
                                  style={{ marginTop: '5px', border: 0, background: 'transparent', color: '#075b3b', cursor: 'pointer', padding: 0 }}
                                >
                                  සැපයිය හැකි ප්‍රමාණය දන්වන්න
                                </button>
                              )}
                            </td>
                          </tr>
                          {expandedAdminAmountsRequestId === request.id && adminProvidedIngredients.length > 0 && (
                            <tr>
                              <td colSpan={showQuantityColumn ? 5 : 4} style={{ padding: '12px 14px', background: '#f8faf8' }}>
                                <strong>
                                  {request.productionEstimate?.medicineName
                                    ? `${request.productionEstimate.medicineName} සඳහා Admin ඇස්තමේන්තුවේ අමුද්‍රව්‍ය තොගය`
                                    : 'Admin ඇස්තමේන්තුවේ අමුද්‍රව්‍ය තොග ප්‍රමාණ'}
                                </strong>
                                {request.productionEstimate?.possibleQuantity != null && (
                                  <p style={{ margin: '5px 0', color: '#64748b' }}>
                                    ඇස්තමේන්තු කළ නිෂ්පාදන ප්‍රමාණය: {request.productionEstimate.possibleQuantity} {request.productionEstimate.packageType || ''}
                                  </p>
                                )}
                                <ul style={{ margin: '6px 0 0', paddingLeft: '20px' }}>
                                  {adminProvidedIngredients.map((ingredient, index) => (
                                    <li key={`${ingredient.name}-${index}`}>
                                      {ingredient.name}: {ingredient.quantity ?? '—'} {ingredient.unit || ''}
                                    </li>
                                  ))}
                                </ul>
                              </td>
                            </tr>
                          )}
                          {responseRequestId === request.id && (
                            <tr>
                              <td colSpan={showQuantityColumn ? 5 : 4} style={{ padding: '14px', background: '#f8faf8' }}>
                                <form
                                  onSubmit={(event) => handleSupplierResponseSubmit(event, request)}
                                  style={{ display: 'grid', gap: '12px' }}
                                >
                                  <strong>සැපයිය හැකි ප්‍රමාණය සහ දිනය පරිපාලක වෙත දන්වන්න</strong>
                                  <small style={{ color: '#64748b' }}>
                                    පරිපාලකගේ ඉල්ලූ දිනයට පෙර හෝ පසුව සැපයිය හැකි දිනය තෝරන්න. ලබාදිය නොහැකි අමුද්‍රව්‍ය සඳහා 0 යොදන්න.
                                  </small>
                                  {responseIngredients.map((ingredient, index) => (
                                    <div
                                      key={`${ingredient.name}-${index}`}
                                      style={{ display: 'grid', gridTemplateColumns: 'minmax(150px, 1fr) minmax(160px, 220px)', gap: '10px', alignItems: 'center' }}
                                    >
                                      <div>
                                        <strong>{ingredient.name}</strong>
                                        {ingredient.adminEstimateQuantity != null && (
                                          <small style={{ display: 'block', color: '#64748b' }}>
                                            Admin ඇස්තමේන්තුවේ ඇතුළත් තොගය: {ingredient.adminEstimateQuantity} {ingredient.adminEstimateUnit}
                                          </small>
                                        )}
                                      </div>
                                      <label style={{ fontSize: '11px', fontWeight: '600' }}>
                                        සැපයිය හැකි ප්‍රමාණය ({ingredient.unit || 'ඒකක'})
                                        <input
                                          type="number"
                                          min="0"
                                          step="any"
                                          required
                                          value={ingredient.availableQuantity}
                                          onChange={(event) => setResponseIngredients((current) =>
                                            current.map((item, itemIndex) => itemIndex === index
                                              ? { ...item, availableQuantity: event.target.value }
                                              : item
                                            )
                                          )}
                                          style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px', border: '1px solid #d5ded7', borderRadius: '6px' }}
                                        />
                                      </label>
                                    </div>
                                  ))}
                                  <label style={{ fontSize: '11px', fontWeight: '600' }}>
                                    ඔබට සැපයිය හැකි දිනය (කලින්/පසුව දිනයක් යෝජනා කළ හැක)
                                    <input
                                      type="date"
                                      min={getTodayDateValue()}
                                      required
                                      value={proposedDeliveryDate}
                                      onChange={(event) => setProposedDeliveryDate(event.target.value)}
                                      style={{ display: 'block', maxWidth: '240px', marginTop: '4px', padding: '8px', border: '1px solid #d5ded7', borderRadius: '6px' }}
                                    />
                                  </label>
                                  <label style={{ fontSize: '11px', fontWeight: '600' }}>
                                    සටහන (විකල්ප)
                                    <textarea
                                      value={supplierNote}
                                      onChange={(event) => setSupplierNote(event.target.value)}
                                      rows={2}
                                      style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px', border: '1px solid #d5ded7', borderRadius: '6px', resize: 'vertical' }}
                                    />
                                  </label>
                                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                                    <button
                                      type="button"
                                      onClick={() => setResponseRequestId('')}
                                      disabled={savingResponseId === request.id}
                                      style={{ padding: '8px 12px', border: '1px solid #d5ded7', borderRadius: '6px', background: '#fff', cursor: 'pointer' }}
                                    >
                                      අවලංගු කරන්න
                                    </button>
                                    <button
                                      type="submit"
                                      disabled={savingResponseId === request.id}
                                      style={{ padding: '8px 12px', border: 0, borderRadius: '6px', background: '#075b3b', color: '#fff', cursor: 'pointer' }}
                                    >
                                      {savingResponseId === request.id ? 'යවමින්...' : 'පරිපාලක වෙත යවන්න'}
                                    </button>
                                  </div>
                                </form>
                              </td>
                            </tr>
                          )}
                          {deliveryRequestId === request.id && (
                            <tr>
                              <td colSpan={showQuantityColumn ? 5 : 4} style={{ padding: '14px', background: '#f8faf8' }}>
                                <form
                                  onSubmit={(event) => handleDeliveryReportSubmit(event, request)}
                                  style={{ display: 'grid', gap: '12px' }}
                                >
                                  <strong>Admin වෙත භාරදුන් සත්‍ය ප්‍රමාණ දැනුම්දෙන්න</strong>
                                  <small style={{ color: '#64748b' }}>
                                    භාරදුන් ප්‍රමාණ සහ දිනය ඇතුළත් කරන්න. Admin ඒවා පරීක්ෂා කර Pharmacy වෙත යොමු කරයි.
                                  </small>
                                  {deliveryIngredients.map((ingredient, index) => (
                                    <label
                                      key={`${ingredient.name}-${index}`}
                                      style={{ display: 'grid', gridTemplateColumns: 'minmax(150px, 1fr) minmax(160px, 220px)', gap: '10px', alignItems: 'center', fontSize: '11px', fontWeight: '600' }}
                                    >
                                      <strong>{ingredient.name}</strong>
                                      <span>
                                        භාරදුන් ප්‍රමාණය ({ingredient.unit || 'ඒකක'})
                                        <input
                                          type="number"
                                          min="0"
                                          step="any"
                                          required
                                          value={ingredient.quantity}
                                          onChange={(event) => {
                                            const quantity = event.currentTarget.value;
                                            setDeliveryIngredients((current) => current.map((item, itemIndex) =>
                                              itemIndex === index ? { ...item, quantity } : item
                                            ));
                                          }}
                                          disabled={savingDeliveryId === request.id}
                                          style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px', border: '1px solid #d5ded7', borderRadius: '6px' }}
                                        />
                                      </span>
                                    </label>
                                  ))}
                                  <label style={{ fontSize: '11px', fontWeight: '600' }}>
                                    භාරදුන් දිනය
                                    <input
                                      type="date"
                                      max={getTodayDateValue()}
                                      required
                                      value={deliveryDate}
                                      onChange={(event) => setDeliveryDate(event.currentTarget.value)}
                                      disabled={savingDeliveryId === request.id}
                                      style={{ display: 'block', maxWidth: '240px', marginTop: '4px', padding: '8px', border: '1px solid #d5ded7', borderRadius: '6px' }}
                                    />
                                  </label>
                                  <label style={{ fontSize: '11px', fontWeight: '600' }}>
                                    සටහන (විකල්ප)
                                    <textarea
                                      value={deliveryNote}
                                      onChange={(event) => setDeliveryNote(event.currentTarget.value)}
                                      rows={2}
                                      disabled={savingDeliveryId === request.id}
                                      style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px', border: '1px solid #d5ded7', borderRadius: '6px', resize: 'vertical' }}
                                    />
                                  </label>
                                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                                    <button
                                      type="button"
                                      onClick={() => setDeliveryRequestId('')}
                                      disabled={savingDeliveryId === request.id}
                                      style={{ padding: '8px 12px', border: '1px solid #d5ded7', borderRadius: '6px', background: '#fff', cursor: 'pointer' }}
                                    >
                                      අවලංගු කරන්න
                                    </button>
                                    <button
                                      type="submit"
                                      disabled={savingDeliveryId === request.id}
                                      style={{ padding: '8px 12px', border: 0, borderRadius: '6px', background: '#075b3b', color: '#fff', cursor: 'pointer' }}
                                    >
                                      {savingDeliveryId === request.id ? 'යවමින්...' : 'භාරදුන් බව Adminට යවන්න'}
                                    </button>
                                  </div>
                                </form>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    }) : (
                      <tr>
                        <td colSpan={showQuantityColumn ? 5 : 4} className="supplier-empty-cell">
                          <i className="bi bi-inbox" />
                          <span>දැනට ඔබට ලැබුණු සැපයුම් ඉල්ලීම් නොමැත.</span>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            <aside className="supplier-side-panels">
              <section className="supplier-panel supplier-profile-panel" id="supplier-details">
                <div className="supplier-panel-heading">
                  <h2><span />සැපයුම්කරුගේ තොරතුරු</h2>
                </div>
                <div className="supplier-profile-heading">
                  <div className="supplier-profile-mark"><i className="bi bi-flower3" /></div>
                  <div>
                    <strong>{supplierName}</strong>
                    <small>සැපයුම්කරු ගිණුම</small>
                  </div>
                </div>
                <div className="supplier-contact-line">
                  <i className="bi bi-telephone-fill" /><span>{supplier?.phone || 'දුරකථන අංකය ඇතුළත් කර නැත'}</span>
                </div>
                <div className="supplier-contact-line">
                  <i className="bi bi-envelope-fill" /><span>{supplier?.email || '—'}</span>
                </div>
                {supplier?.address && (
                  <div className="supplier-contact-line">
                    <i className="bi bi-geo-alt-fill" /><span>{supplier.address}</span>
                  </div>
                )}
              </section>

              <section className="supplier-panel supplier-help-panel">
                <div className="supplier-panel-heading"><h2><span />උදව් සහ සහාය</h2></div>
                <p>සැපයුම් ඉල්ලීම් පිළිබඳ සහාය අවශ්‍ය නම් පද්ධති පරිපාලක අමතන්න.</p>
              </section>
            </aside>
          </div>
        </div>
      </main>
    </div>
  );
}
