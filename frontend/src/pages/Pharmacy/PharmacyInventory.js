import React, { useState, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { db } from '../../firebase/firebase';
import { addDoc, collection, onSnapshot, updateDoc, deleteDoc, doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import {
  BOTTLE_STOCK_UNITS,
  BOTTLE_STOCK_DEFAULTS,
  calculateMedicineQuantity,
  calculateTotalQuantity,
  isBottleMedicine,
  isBottleUnit
} from '../../utils/medicineQuantity';
import {
  compareInventoryItemCodes,
  ensureInventoryItemCode,
  ensureInventoryPackageItemCodes,
  getHighestInventoryItemNumber,
  isInventoryItemCode
} from '../../utils/inventoryCodes';
import {
  DEFAULT_INVENTORY_THRESHOLD,
  getInventoryIngredients,
  getInventoryItemCodeForStockRow,
  getInventoryQuantity,
  getInventoryThreshold,
  isLowStock
} from '../../utils/inventoryStock';
import {
  calculateRecipeProductionEstimate,
  convertIngredientQuantity
} from '../../utils/medicineRecipes';
import { groupVerifiedIngredientDeliveries } from '../../utils/ingredientDeliveries';

// Component & CSS Imports
import SidebarPhar from '../../components/Sidebar_phar';
import './PharmacyDashboard.css';

export { calculateTotalQuantity };

const AYURVEDIC_MEDICINES = [
  'ත්‍රිඵලා පෙති',
  'සරස්වතාරිෂ්ටය',
  'ජීවලේප ආලේපනය',
  'බුද්ධරාජ කල්ක (ගුලි)',
  'කොලසැලෙස්මා තෛලය',
  'අරළු පෙති'
];

const DOSAGE_OPTIONS = [
  '1 වේලකට 1 බැගින්',
  '1 වේලකට 2 බැගින්',
  'උදේ සවස 1 බැගින්',
  'දිනකට 3 වරක්',
  'අවශ්‍ය පරිදි',
  'බිංදු 5-10 බැගින්',
  'තේ හැඳි 1 බැගින්',
  'මේස හැඳි 1 බැගින්'
];

const getInventoryDisplayRows = (item) => {
  if (item.bottleStock) {
    return BOTTLE_STOCK_UNITS.map(({ key, label }) => ({
      key,
      packageUnit: key,
      unit: label,
      quantity: Number(item.bottleStock[key] ?? 0)
    }));
  }
  return [{
    key: 'default',
    unit: item.unit || 'ඒකක',
    quantity: getInventoryQuantity(item)
  }];
};

const formatInventoryDateTime = (value) => {
  const date = value?.toDate ? value.toDate() : value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleString() : '—';
};

export default function PharmacyInventory() {
  const navigate = useNavigate();
  const location = useLocation();
  const [inventory, setInventory] = useState([]);
  const [ingredientsInventory, setIngredientsInventory] = useState([]);
  const [lowStockRequests, setLowStockRequests] = useState([]);
  const [verifiedIngredientDeliveries, setVerifiedIngredientDeliveries] = useState([]);
  const [productionRequests, setProductionRequests] = useState([]);
  const [medicineRecipes, setMedicineRecipes] = useState([]);
  const [submittingProductionId, setSubmittingProductionId] = useState(null);
  const [todaysUsage, setTodaysUsage] = useState({});
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [activeTab, setActiveTab] = useState(
    new URLSearchParams(location.search).get('tab') === 'ingredients' ? 'ingredients' : 'medicines'
  );
  
  // Modal State
  const [showModal, setShowModal] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [currentId, setCurrentId] = useState(null);

  // Form Fields
  const [medName, setMedName] = useState('');
  const [category, setCategory] = useState('');
  const [ingredients, setIngredients] = useState('');
  const [quantity, setQuantity] = useState('');
  const [unit, setUnit] = useState('');
  const [bottleStock, setBottleStock] = useState({ ...BOTTLE_STOCK_DEFAULTS });
  const [volumePerBottleMl, setVolumePerBottleMl] = useState('');
  const [minLevel, setMinLevel] = useState('');
  const [dosageOption, setDosageOption] = useState('');
  const [showIngredientModal, setShowIngredientModal] = useState(false);
  const [editingIngredientId, setEditingIngredientId] = useState(null);
  const [ingredientName, setIngredientName] = useState('');
  const [ingredientQuantity, setIngredientQuantity] = useState('');
  const [ingredientUnit, setIngredientUnit] = useState('');
  const [ingredientMinLevel, setIngredientMinLevel] = useState(String(DEFAULT_INVENTORY_THRESHOLD));
  const [showIngredientSupplyRequestModal, setShowIngredientSupplyRequestModal] = useState(false);
  const [ingredientSupplyRequestItem, setIngredientSupplyRequestItem] = useState(null);
  const [ingredientSupplyRequestQuantity, setIngredientSupplyRequestQuantity] = useState('');
  const [submittingIngredientSupplyRequest, setSubmittingIngredientSupplyRequest] = useState(false);

  useEffect(() => {
    // 1. Inventory Real-time Listener
    const bottleStockMigrations = new Set();
    const bottleMedicineSeeds = new Set();
    const unsubInventory = onSnapshot(collection(db, 'inventory'), (snapshot) => {
      const list = [];
      const seenNames = new Set();
      const minimumMedicineNumber = getHighestInventoryItemNumber(
        snapshot.docs.map((itemDoc) => itemDoc.data()),
        'MED'
      );

      for (const medicineName of ['සරස්වතාරිෂ්ටය', 'කොලසැලෙස්මා තෛලය']) {
        const medicineExists = snapshot.docs.some((itemDoc) =>
          itemDoc.data().name?.trim() === medicineName
        );
        if (medicineExists || bottleMedicineSeeds.has(medicineName)) continue;

        bottleMedicineSeeds.add(medicineName);
        const medicineRef = doc(collection(db, 'inventory'));
        const payload = {
          name: medicineName,
          category: medicineName === 'සරස්වතාරිෂ්ටය' ? 'Syrup' : 'Oil',
          ingredients: getInventoryIngredients({ name: medicineName }),
          quantity: BOTTLE_STOCK_DEFAULTS.bottle,
          unit: 'බෝතල්',
          bottleStock: { ...BOTTLE_STOCK_DEFAULTS },
          minLevel: DEFAULT_INVENTORY_THRESHOLD,
          dosageOption: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        };
        ensureInventoryItemCode(db, medicineRef, 'MED', minimumMedicineNumber, payload).catch((error) => {
          bottleMedicineSeeds.delete(medicineName);
          console.error(`Error adding bottle medicine ${medicineName}:`, error);
        });
      }

      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        const trimmedName = data.name?.trim();

        if (trimmedName && !seenNames.has(trimmedName)) {
          seenNames.add(trimmedName);
          const itemCode = isInventoryItemCode('MED', data.itemCode) ? data.itemCode : '...';
          const existingBottleStock = data.bottleStock;
          const needsBottleStockMigration =
            isBottleMedicine(trimmedName) &&
            (!existingBottleStock ||
              BOTTLE_STOCK_UNITS.some(({ key }) => Number(existingBottleStock[key]) <= 0));
          const bottleStock = isBottleMedicine(trimmedName)
            ? {
                bottle: Number(existingBottleStock?.bottle) > 0
                  ? Number(existingBottleStock.bottle)
                  : BOTTLE_STOCK_DEFAULTS.bottle,
                halfBottle: Number(existingBottleStock?.halfBottle) > 0
                  ? Number(existingBottleStock.halfBottle)
                  : BOTTLE_STOCK_DEFAULTS.halfBottle,
                quarterBottle: Number(existingBottleStock?.quarterBottle) > 0
                  ? Number(existingBottleStock.quarterBottle)
                  : BOTTLE_STOCK_DEFAULTS.quarterBottle
              }
            : null;
          list.push({ id: docSnap.id, ...data, itemCode, ...(bottleStock ? { bottleStock } : {}) });

          if (needsBottleStockMigration && !bottleStockMigrations.has(docSnap.id)) {
            bottleStockMigrations.add(docSnap.id);
            updateDoc(docSnap.ref, {
              bottleStock,
              quantity: bottleStock.bottle,
              unit: 'බෝතල්'
            }).catch((error) => {
              bottleStockMigrations.delete(docSnap.id);
              console.error('Error initializing bottle-size inventory:', error);
            });
          }

          if (bottleStock) {
            ensureInventoryPackageItemCodes(
              db,
              docSnap.ref,
              'MED',
              minimumMedicineNumber,
              BOTTLE_STOCK_UNITS.map(({ key }) => key)
            ).catch((error) => {
              console.error('Error assigning medicine package codes:', error);
            });
          } else if (!isInventoryItemCode('MED', data.itemCode)) {
            ensureInventoryItemCode(db, docSnap.ref, 'MED', minimumMedicineNumber).catch((error) => {
              console.error('Error assigning medicine inventory code:', error);
            });
          }
        }
      });

      setInventory(list);
      setLoading(false);
    }, (error) => {
      console.error("Error fetching inventory: ", error);
      setLoading(false);
    });

    const unsubIngredients = onSnapshot(collection(db, 'ingredients'), (snapshot) => {
      const minimumIngredientNumber = getHighestInventoryItemNumber(
        snapshot.docs.map((itemDoc) => itemDoc.data()),
        'ING'
      );
      setIngredientsInventory(snapshot.docs.map((ingredientDoc) => {
        const data = ingredientDoc.data();
        const itemCode = isInventoryItemCode('ING', data.itemCode) ? data.itemCode : '...';
        if (!isInventoryItemCode('ING', data.itemCode)) {
          ensureInventoryItemCode(db, ingredientDoc.ref, 'ING', minimumIngredientNumber).catch((error) => {
            console.error('Error assigning ingredient inventory code:', error);
          });
        }
        return { id: ingredientDoc.id, ...data, itemCode };
      }));
    }, (error) => {
      console.error('Error fetching ingredient inventory:', error);
    });

    const unsubProductionRequests = onSnapshot(collection(db, 'low_stock_requests'), (snapshot) => {
      const requests = snapshot.docs.map((requestDoc) => ({
        id: requestDoc.id,
        ...requestDoc.data()
      }));
      setLowStockRequests(requests);
      setProductionRequests(requests.filter((request) =>
          ['pending', 'waiting_for_deliveries'].includes(request.pharmacyProduction?.status)
        ));
    }, (error) => {
      console.error('Error fetching Pharmacy production requests:', error);
    });

    const unsubVerifiedIngredientDeliveries = onSnapshot(collection(db, 'supplier_requests'), (snapshot) => {
      setVerifiedIngredientDeliveries(snapshot.docs
        .map((requestDoc) => ({ id: requestDoc.id, ...requestDoc.data() }))
        .filter((request) => request.deliveryVerification?.ingredients?.length)
        .sort((left, right) =>
          (right.deliveryVerification.verifiedAt?.toMillis?.() || 0) -
          (left.deliveryVerification.verifiedAt?.toMillis?.() || 0)
        ));
    }, (error) => {
      console.error('Error fetching Admin-verified ingredient deliveries:', error);
    });

    const unsubMedicineRecipes = onSnapshot(collection(db, 'medicine_recipes'), (snapshot) => {
      setMedicineRecipes(snapshot.docs.map((recipeDoc) => ({
        id: recipeDoc.id,
        ...recipeDoc.data()
      })));
    }, (error) => {
      console.error('Error fetching medicine recipes:', error);
    });

    // Prescriptions Usage Real-time Listener (Only for Displaying Today's Issued Badge)
    const unsubPrescriptions = onSnapshot(collection(db, 'pharmacy_prescriptions'), (snapshot) => {
      const usageMap = {};
      const today = new Date();

      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        let presDate = null;

        if (data.createdAt) {
          presDate = typeof data.createdAt.toDate === 'function' ? data.createdAt.toDate() : new Date(data.createdAt);
        }

        if (presDate && (data.status === 'Completed' || data.status === 'Issued')) {
          const isToday = 
            presDate.getDate() === today.getDate() &&
            presDate.getMonth() === today.getMonth() &&
            presDate.getFullYear() === today.getFullYear();

          if (isToday && data.medicines && Array.isArray(data.medicines)) {
            data.medicines.forEach(med => {
              const name = med.name?.trim();
              const issued = calculateMedicineQuantity(med);

              if (name && issued.quantity > 0) {
                if (!usageMap[name]) {
                  usageMap[name] = { total: 0, byUnit: {} };
                }
                usageMap[name].total += issued.quantity;
                usageMap[name].byUnit[issued.unit] =
                  (usageMap[name].byUnit[issued.unit] || 0) + issued.quantity;
              }
            });
          }
        }
      });

      setTodaysUsage(usageMap);
    }, (error) => {
      console.error("Error fetching prescriptions usage: ", error);
    });

    return () => {
      unsubInventory();
      unsubIngredients();
      unsubProductionRequests();
      unsubVerifiedIngredientDeliveries();
      unsubMedicineRecipes();
      unsubPrescriptions();
    };
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const usesBottleStock = isBottleMedicine(medName);
    if (!medName || (!usesBottleStock && (!quantity || !unit))) {
      alert('කරුණාකර අවශ්‍ය සියලුම තොරතුරු පුරවන්න.');
      return;
    }

    const parsedBottleStock = {};
    if (usesBottleStock) {
      for (const stockUnit of BOTTLE_STOCK_UNITS) {
        const value = bottleStock[stockUnit.key];
        const parsedValue = Number(value);
        if (value === '' || !Number.isFinite(parsedValue) || parsedValue < 0) {
          alert('බෝතල්, භාග බෝතල් සහ කාල බෝතල් තොග ප්‍රමාණ තුනම ඇතුළත් කරන්න.');
          return;
        }
        parsedBottleStock[stockUnit.key] = parsedValue;
      }
    }

    const parsedQuantity = usesBottleStock ? parsedBottleStock.bottle : Number(quantity);
    if (!Number.isFinite(parsedQuantity) || parsedQuantity < 0) {
      alert('තොග ප්‍රමාණය 0 හෝ ඊට වැඩි සංඛ්‍යාවක් විය යුතුය.');
      return;
    }

    const bottleUnit = !usesBottleStock && isBottleUnit(unit);
    const parsedBottleVolume = Number(volumePerBottleMl);
    if (bottleUnit && (!Number.isFinite(parsedBottleVolume) || parsedBottleVolume <= 0)) {
      alert('බෝතල් ඒකකය භාවිතා කරන විට එක් බෝතලයක mL ප්‍රමාණය ඇතුළත් කරන්න.');
      return;
    }

    try {
      const payload = {
        name: medName,
        category: category || 'Tablet',
        ingredients: ingredients.trim(),
        quantity: parsedQuantity,
        unit: usesBottleStock ? 'බෝතල්' : unit,
        bottleStock: usesBottleStock ? parsedBottleStock : null,
        volumePerBottleMl: bottleUnit ? parsedBottleVolume : null,
        minLevel: Number(minLevel || DEFAULT_INVENTORY_THRESHOLD),
        dosageOption: dosageOption || '',
        updatedAt: serverTimestamp()
      };

      if (isEditing) {
        const medRef = doc(db, 'inventory', currentId);
        await updateDoc(medRef, payload);
        alert('ඖෂධ තොරතුරු සාර්ථකව යාවත්කාලීන කරන ලදී!');
      } else {
        const existingMedicine = inventory.find((item) =>
          item.name?.trim() === medName.trim()
        );
        if (existingMedicine) {
          const medRef = doc(db, 'inventory', existingMedicine.id);
          await updateDoc(medRef, payload);
          alert('ඖෂධ තොගය සාර්ථකව යාවත්කාලීන කරන ලදී!');
        } else {
        payload.createdAt = serverTimestamp();
        const medicineRef = doc(collection(db, 'inventory'));
        await ensureInventoryItemCode(db, medicineRef, 'MED', getHighestInventoryItemNumber(inventory, 'MED'), payload);
        alert('නව ඖෂධය සාර්ථකව එක් කරන ලදී!');
        }
      }

      setShowModal(false);
    } catch (error) {
      console.error("Error saving medicine: ", error);
      alert('දෝෂයක් සිදු විය.');
    }
  };

  const handleIngredientSubmit = async (e) => {
    e.preventDefault();
    if (!ingredientName.trim() || ingredientQuantity === '' || !ingredientUnit.trim()) {
      alert('කරුණාකර අමුද්‍රව්‍යයේ නම, ප්‍රමාණය සහ ඒකකය ඇතුළත් කරන්න.');
      return;
    }

    try {
      const payload = {
        name: ingredientName.trim(),
        quantity: Number(ingredientQuantity),
        unit: ingredientUnit.trim(),
        minLevel: Number(ingredientMinLevel || DEFAULT_INVENTORY_THRESHOLD),
        updatedAt: serverTimestamp()
      };

      if (editingIngredientId) {
        await updateDoc(doc(db, 'ingredients', editingIngredientId), payload);
      } else {
        const ingredientRef = doc(collection(db, 'ingredients'));
        payload.createdAt = serverTimestamp();
        await ensureInventoryItemCode(
          db,
          ingredientRef,
          'ING',
          getHighestInventoryItemNumber(ingredientsInventory, 'ING'),
          payload
        );
      }

      setShowIngredientModal(false);
    } catch (error) {
      console.error('Error saving ingredient inventory item:', error);
      alert('අමුද්‍රව්‍ය තොගය සුරැකීමේදී දෝෂයක් ඇති විය.');
    }
  };

  const handleIngredientSupplyRequest = async (e) => {
    e.preventDefault();
    const requestedQuantity = Number(ingredientSupplyRequestQuantity);
    if (
      !ingredientSupplyRequestItem ||
      !Number.isFinite(requestedQuantity) ||
      requestedQuantity <= 0
    ) {
      alert('සැපයුම්කරුගෙන් ඉල්ලන නිවැරදි ප්‍රමාණයක් ඇතුළත් කරන්න.');
      return;
    }

    setSubmittingIngredientSupplyRequest(true);
    try {
      const item = ingredientSupplyRequestItem;
      const unit = item.unit || 'ඒකක';
      await addDoc(collection(db, 'low_stock_requests'), {
        requestType: 'ingredient',
        ingredientId: item.id,
        ingredientName: item.name,
        itemName: item.name,
        itemCode: item.itemCode,
        ingredientNames: [item.name],
        ingredients: [{ name: item.name, quantity: requestedQuantity, unit }],
        quantity: requestedQuantity,
        unit,
        currentStock: getInventoryQuantity(item),
        threshold: getInventoryThreshold(item),
        status: 'pending_admin',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      setShowIngredientSupplyRequestModal(false);
      setIngredientSupplyRequestItem(null);
      alert('අමුද්‍රව්‍ය සැපයුම් ඉල්ලීම පරිපාලක වෙත යවන ලදී.');
    } catch (error) {
      console.error('Error creating ingredient supply request:', error);
      alert('අමුද්‍රව්‍ය සැපයුම් ඉල්ලීම යැවීමේදී දෝෂයක් ඇති විය.');
    } finally {
      setSubmittingIngredientSupplyRequest(false);
    }
  };

  const handleCompleteProduction = async (event, productionRequest) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const production = productionRequest.pharmacyProduction || {};
    const producedQuantity = Number(formData.get('producedQuantity'));
    const expiryDate = String(formData.get('expiryDate') || '');
    const today = new Date();
    const todayText = [
      today.getFullYear(),
      String(today.getMonth() + 1).padStart(2, '0'),
      String(today.getDate()).padStart(2, '0')
    ].join('-');
    const dateParts = expiryDate.split('-').map(Number);
    const parsedExpiryDate = new Date(dateParts[0], dateParts[1] - 1, dateParts[2]);
    const validExpiryDate = /^\d{4}-\d{2}-\d{2}$/.test(expiryDate) &&
      dateParts.length === 3 &&
      parsedExpiryDate.getFullYear() === dateParts[0] &&
      parsedExpiryDate.getMonth() === dateParts[1] - 1 &&
      parsedExpiryDate.getDate() === dateParts[2] &&
      expiryDate >= todayText;

    if (!Number.isInteger(producedQuantity) || producedQuantity <= 0 || !validExpiryDate) {
      alert('නිෂ්පාදනය කළ නිවැරදි ප්‍රමාණයක් සහ අදින් පසු කල් ඉකුත් වන දිනයක් ඇතුළත් කරන්න.');
      return;
    }

    const targetMedicine = inventory.find((item) =>
      item.name === production.itemName &&
      (!production.packageUnit || item.bottleStock)
    ) || inventory.find((item) => item.name === production.itemName);
    if (!targetMedicine) {
      alert('මෙම ඉල්ලීමට අදාළ ඖෂධය තොගයේ සොයාගත නොහැක.');
      return;
    }
    if (!production.recipeId) {
      alert('මෙම ඉල්ලීමට වට්ටෝරුවක් සම්බන්ධ කර නැත. Admin වෙත දැනුම් දෙන්න.');
      return;
    }

    setSubmittingProductionId(productionRequest.id);
    try {
      const requestRef = doc(db, 'low_stock_requests', productionRequest.id);
      const medicineRef = doc(db, 'inventory', targetMedicine.id);
      const recipeRef = doc(db, 'medicine_recipes', production.recipeId);
      const knownRecipe = medicineRecipes.find((recipe) => recipe.id === production.recipeId);
      if (!knownRecipe) {
        throw new Error('මෙම ඖෂධයේ වට්ටෝරුව සොයාගත නොහැක. Admin වෙත දැනුම් දෙන්න.');
      }

      const ingredientNameKeys = new Set((knownRecipe.ingredients || []).map((ingredient) =>
        String(ingredient.name || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase()
      ));
      const ingredientStock = ingredientsInventory.filter((item) =>
        ingredientNameKeys.has(String(item.name || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase())
      );

      const productionResult = await runTransaction(db, async (transaction) => {
        const [requestSnapshot, medicineSnapshot, recipeSnapshot, ...ingredientSnapshots] = await Promise.all([
          transaction.get(requestRef),
          transaction.get(medicineRef),
          transaction.get(recipeRef),
          ...ingredientStock.map((item) => transaction.get(doc(db, 'ingredients', item.id)))
        ]);
        if (!requestSnapshot.exists() || !medicineSnapshot.exists() || !recipeSnapshot.exists()) {
          throw new Error('නිෂ්පාදන ඉල්ලීම, ඖෂධය හෝ වට්ටෝරුව සොයාගත නොහැක.');
        }

        const requestData = requestSnapshot.data();
        const currentProduction = requestData.pharmacyProduction || {};
        if (!['pending', 'waiting_for_deliveries'].includes(currentProduction.status)) {
          throw new Error('මෙම නිෂ්පාදන ඉල්ලීම දැනටමත් සම්පූර්ණ කර හෝ වෙනස් කර ඇත.');
        }
        const recipe = { id: recipeSnapshot.id, ...recipeSnapshot.data() };
        const expectedQuantity = Number(currentProduction.expectedQuantity);
        const totalProducedBefore = Number(
          currentProduction.totalProducedQuantity ?? currentProduction.producedQuantity
        ) || 0;
        const remainingQuantity = expectedQuantity - totalProducedBefore;
        if (!Number.isFinite(expectedQuantity) || remainingQuantity <= 0 || producedQuantity > remainingQuantity) {
          throw new Error('නිෂ්පාදන ප්‍රමාණය ඉල්ලූ ප්‍රමාණයට වඩා වැඩි විය නොහැක.');
        }

        const ingredientEntries = ingredientSnapshots.map((snapshot, index) => {
          if (!snapshot.exists()) return null;
          const item = snapshot.data();
          return {
            ref: doc(db, 'ingredients', ingredientStock[index].id),
            name: item.name || '',
            nameKey: String(item.name || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase(),
            unit: item.unit || '',
            quantity: Number(item.quantity) || 0,
            remaining: Number(item.quantity) || 0
          };
        }).filter(Boolean);

        const productionEstimate = calculateRecipeProductionEstimate(recipe, ingredientEntries);
        if (!productionEstimate || producedQuantity > productionEstimate.possibleQuantity) {
          throw new Error('දැනට ඇති අමුද්‍රව්‍ය ප්‍රමාණයෙන් මෙම නිෂ්පාදනය කළ නොහැක.');
        }

        for (const recipeIngredient of recipe.ingredients || []) {
          const recipeUnit = recipeIngredient.unit || '';
          let quantityNeeded = Number(recipeIngredient.quantity) * producedQuantity;
          if (!Number.isFinite(quantityNeeded) || quantityNeeded <= 0) {
            throw new Error(`වට්ටෝරුවේ ${recipeIngredient.name} ප්‍රමාණය වලංගු නැත.`);
          }

          const nameKey = String(recipeIngredient.name || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase();
          const matchingStocks = ingredientEntries.filter((entry) => entry.nameKey === nameKey);
          for (const stock of matchingStocks) {
            const availableInRecipeUnit = convertIngredientQuantity(stock.remaining, stock.unit, recipeUnit);
            if (availableInRecipeUnit === null || availableInRecipeUnit <= 0) continue;

            const usedInRecipeUnit = Math.min(quantityNeeded, availableInRecipeUnit);
            const usedInStockUnit = convertIngredientQuantity(usedInRecipeUnit, recipeUnit, stock.unit);
            if (usedInStockUnit === null) continue;

            stock.remaining = Math.max(0, stock.remaining - usedInStockUnit);
            quantityNeeded -= usedInRecipeUnit;
            if (quantityNeeded <= 0.0000001) break;
          }
          if (quantityNeeded > 0.0000001) {
            throw new Error(`${recipeIngredient.name} ප්‍රමාණවත් නොවන නිසා නිෂ්පාදනය සම්පූර්ණ කළ නොහැක.`);
          }
        }

        const medicine = medicineSnapshot.data();
        const packageUnit = currentProduction.packageUnit;
        if (packageUnit) {
          if (!BOTTLE_STOCK_UNITS.some((unit) => unit.key === packageUnit) || !medicine.bottleStock) {
            throw new Error('මෙම ඖෂධ ඇසුරුම් ඒකකය තොගයට ගැළපෙන්නේ නැත.');
          }
          const nextPackageQuantity = (Number(medicine.bottleStock[packageUnit]) || 0) + producedQuantity;
          transaction.update(medicineRef, {
            [`bottleStock.${packageUnit}`]: nextPackageQuantity,
            ...(packageUnit === 'bottle' ? { quantity: nextPackageQuantity } : {}),
            [`packageExpiryDates.${packageUnit}`]: expiryDate,
            [`packageExpiryDateSources.${packageUnit}`]: 'production',
            updatedAt: serverTimestamp()
          });
        } else {
          transaction.update(medicineRef, {
            quantity: (Number(medicine.quantity) || 0) + producedQuantity,
            expiryDate,
            expiryDateSource: 'production',
            updatedAt: serverTimestamp()
          });
        }

        ingredientEntries.forEach((ingredient) => {
          transaction.update(ingredient.ref, {
            quantity: ingredient.remaining,
            updatedAt: serverTimestamp()
          });
        });
        const totalProducedQuantity = totalProducedBefore + producedQuantity;
        const productionComplete = totalProducedQuantity >= expectedQuantity;
        transaction.update(requestRef, {
          status: productionComplete ? 'production_completed' : 'awaiting_pharmacy_production',
          pharmacyProduction: {
            ...currentProduction,
            status: productionComplete ? 'completed' : 'pending',
            producedQuantity: totalProducedQuantity,
            totalProducedQuantity,
            lastProducedQuantity: producedQuantity,
            expiryDate,
            ...(productionComplete
              ? { completedAt: serverTimestamp() }
              : { lastProducedAt: serverTimestamp() }),
            updatedAt: serverTimestamp()
          },
          updatedAt: serverTimestamp()
        });
        return { totalProducedQuantity, expectedQuantity, productionComplete };
      });
      alert(productionResult.productionComplete
        ? 'නිෂ්පාදනය සම්පූර්ණ කර ඖෂධ තොගය සහ කල් ඉකුත් වන දිනය යාවත්කාලීන කරන ලදී.'
        : 'නිෂ්පාදිත ඖෂධ තොගයට එක් කළා. ඉතිරි ප්‍රමාණය පසුව නිෂ්පාදනය කළ හැක.');
    } catch (error) {
      console.error('Error completing Pharmacy production:', error);
      alert(error.message || 'නිෂ්පාදනය සුරැකීමේදී දෝෂයක් ඇති විය.');
    } finally {
      setSubmittingProductionId(null);
    }
  };

  const handleOpenIngredientSupplyRequest = (item) => {
    const shortage = Math.max(0, getInventoryThreshold(item) - getInventoryQuantity(item));
    setIngredientSupplyRequestItem(item);
    setIngredientSupplyRequestQuantity(String(shortage));
    setShowIngredientSupplyRequestModal(true);
  };

  const handleOpenIngredientModal = (item = null) => {
    setEditingIngredientId(item?.id || null);
    setIngredientName(item?.name || '');
    setIngredientQuantity(item?.quantity ?? '');
    setIngredientUnit(item?.unit || '');
    setIngredientMinLevel(String(getInventoryThreshold(item || {})));
    setShowIngredientModal(true);
  };

  const handleDeleteIngredient = async (id) => {
    if (!window.confirm('මෙම අමුද්‍රව්‍ය තොගය මකා දැමීමට ඔබට විශ්වාසද?')) return;
    try {
      await deleteDoc(doc(db, 'ingredients', id));
    } catch (error) {
      console.error('Error deleting ingredient inventory item:', error);
      alert('අමුද්‍රව්‍ය තොගය මකා දැමීමේදී දෝෂයක් ඇති විය.');
    }
  };

  const handleOpenAddModal = () => {
    setIsEditing(false);
    setCurrentId(null);
    setMedName(AYURVEDIC_MEDICINES[0]);
    setCategory('Tablet');
    setIngredients(getInventoryIngredients({ name: AYURVEDIC_MEDICINES[0] }));
    setQuantity('');
    setUnit('Tablets');
    setBottleStock({ ...BOTTLE_STOCK_DEFAULTS });
    setVolumePerBottleMl('');
    setMinLevel(String(DEFAULT_INVENTORY_THRESHOLD));
    setDosageOption(DOSAGE_OPTIONS[0]);
    setShowModal(true);
  };

  const handleOpenEditModal = (item) => {
    setIsEditing(true);
    setCurrentId(item.id);
    setMedName(item.name || AYURVEDIC_MEDICINES[0]);
    setCategory(item.category || '');
    setIngredients(getInventoryIngredients(item));
    setQuantity(item.quantity || '');
    setUnit(item.unit || '');
    const bottleStock = item.bottleStock || {
      bottle: isBottleMedicine(item.name)
        ? (Number(item.quantity) > 0 ? Number(item.quantity) : BOTTLE_STOCK_DEFAULTS.bottle)
        : (item.quantity ?? ''),
      halfBottle: isBottleMedicine(item.name) ? BOTTLE_STOCK_DEFAULTS.halfBottle : '',
      quarterBottle: isBottleMedicine(item.name) ? BOTTLE_STOCK_DEFAULTS.quarterBottle : ''
    };
    setBottleStock({
      bottle: String(bottleStock.bottle ?? ''),
      halfBottle: String(bottleStock.halfBottle ?? ''),
      quarterBottle: String(bottleStock.quarterBottle ?? '')
    });
    setVolumePerBottleMl(item.volumePerBottleMl ?? '');
    setMinLevel(String(getInventoryThreshold(item)));
    setDosageOption(item.dosageOption || '');
    setShowModal(true);
  };

  const handleDelete = async (id) => {
    if (window.confirm('මෙම ඖෂධය මකා දැමීමට ඔබට විශ්වාසද?')) {
      try {
        await deleteDoc(doc(db, 'inventory', id));
      } catch (error) {
        console.error("Error deleting: ", error);
      }
    }
  };

  const filteredInventory = inventory.filter(item => 
    item.name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
    item.category?.toLowerCase().includes(searchTerm.toLowerCase()) ||
    item.itemCode?.toLowerCase().includes(searchTerm.toLowerCase())
  );
  const filteredIngredients = ingredientsInventory.filter((item) =>
    item.name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
    item.itemCode?.toLowerCase().includes(searchTerm.toLowerCase())
  );
  const inventoryRows = filteredInventory.flatMap((item) =>
    getInventoryDisplayRows(item).map((stockRow) => ({ item, stockRow }))
  ).sort((left, right) =>
    compareInventoryItemCodes(
      getInventoryItemCodeForStockRow(left.item, left.stockRow),
      getInventoryItemCodeForStockRow(right.item, right.stockRow),
      'MED'
    )
  );
  const lowStockItems = inventory.flatMap((item) =>
    getInventoryDisplayRows(item)
      .filter((row) => isLowStock({ quantity: row.quantity, minLevel: item.minLevel }))
      .map((row) => ({ name: item.name, quantity: row.quantity, unit: row.unit }))
  );
  const verifiedIngredientDeliveryGroups =
    groupVerifiedIngredientDeliveries(verifiedIngredientDeliveries);
  const productionTaskViews = productionRequests.map((request) => {
    const production = request.pharmacyProduction || {};
    const recipe = medicineRecipes.find((item) => item.id === production.recipeId);
    const estimate = recipe
      ? calculateRecipeProductionEstimate(recipe, ingredientsInventory)
      : null;
    const expectedQuantity = Number(production.expectedQuantity) || 0;
    const totalProducedQuantity = Number(
      production.totalProducedQuantity ?? production.producedQuantity
    ) || 0;
    const remainingQuantity = Math.max(0, expectedQuantity - totalProducedQuantity);
    const maxQuantity = estimate
      ? Math.min(remainingQuantity, estimate.possibleQuantity)
      : 0;
    const storedDueDate = production.dueAt?.toDate
      ? production.dueAt.toDate()
      : production.dueAt
        ? new Date(production.dueAt)
        : null;
    const latestVerifiedDelivery = verifiedIngredientDeliveries.find((delivery) =>
      delivery.lowStockRequestId === request.id
    );
    const verifiedAt = latestVerifiedDelivery?.deliveryVerification.verifiedAt;
    const fallbackDueDate = verifiedAt?.toDate
      ? new Date(verifiedAt.toDate().getTime() + 24 * 60 * 60 * 1000)
      : null;
    const dueDate = storedDueDate || fallbackDueDate;
    return {
      request,
      production,
      recipe,
      estimate,
      maxQuantity,
      remainingQuantity,
      totalProducedQuantity,
      dueDate
    };
  });
  const verifiedDeliverySummaryViews = verifiedIngredientDeliveryGroups.map((group) => {
    const request = lowStockRequests.find((item) => item.id === group.id);
    const production = request?.pharmacyProduction || {};
    const recipeId = production.recipeId || request?.productionEstimate?.recipeId;
    const recipe = medicineRecipes.find((item) => item.id === recipeId);
    const estimate = recipe
      ? calculateRecipeProductionEstimate(recipe, group.ingredients)
      : null;
    const expectedQuantity = Number(production.expectedQuantity ?? request?.quantity) || 0;
    const totalProducedQuantity = Number(
      production.totalProducedQuantity ?? production.producedQuantity
    ) || 0;
    const remainingQuantity = Math.max(0, expectedQuantity - totalProducedQuantity);
    const medicineQuantity = production.status === 'completed'
      ? totalProducedQuantity
      : estimate
        ? Math.min(
          estimate.possibleQuantity,
          expectedQuantity > 0 ? remainingQuantity : estimate.possibleQuantity
        )
        : null;
    return {
      group,
      request,
      recipe,
      estimate,
      medicineQuantity,
      isCompleted: production.status === 'completed'
    };
  });
  const currentDate = new Date();
  const currentDateValue = [
    currentDate.getFullYear(),
    String(currentDate.getMonth() + 1).padStart(2, '0'),
    String(currentDate.getDate()).padStart(2, '0')
  ].join('-');

  return (
    <div className="doctor-container pharmacy-inventory-layout">
      <SidebarPhar />

      <main className="doctor-main pharmacy-inventory-main">
        <header className="top-bar">
          <div className="welcome-msg">
            🌿 ඖෂධශාලා තොග කළමනාකරණය
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <button
              type="button"
              aria-label={`අඩු තොග දැනුම්දීම් ${lowStockItems.length}`}
              onClick={() => navigate('/pharmacy/low-stock')}
              style={{ position: 'relative', width: '38px', height: '38px', borderRadius: '50%', border: '1px solid #e2e8f0', background: '#fff', color: '#64748b', cursor: 'pointer' }}
            >
              <i className="bi bi-bell-fill"></i>
              {lowStockItems.length > 0 && (
                <span style={{ position: 'absolute', top: '-5px', right: '-5px', minWidth: '18px', height: '18px', lineHeight: '18px', borderRadius: '9px', background: '#dc2626', color: '#fff', fontSize: '10px', fontWeight: '700' }}>
                  {lowStockItems.length}
                </span>
              )}
            </button>
            <button
              onClick={() => activeTab === 'medicines' ? handleOpenAddModal() : handleOpenIngredientModal()}
              style={{ background: '#1a5a38', color: '#fff', border: 'none', padding: '10px 20px', borderRadius: '12px', fontWeight: 'bold', cursor: 'pointer', fontSize: '13px', display: 'flex', alignItems: 'center', gap: '8px' }}
            >
              {activeTab === 'medicines' ? '+ නව ඖෂධයක් එක් කරන්න' : '+ නව අමුද්‍රව්‍යයක් එක් කරන්න'}
            </button>
          </div>
        </header>

        {verifiedIngredientDeliveryGroups.length > 0 && (
          <section style={{ margin: '18px 0', padding: '18px', border: '1px solid #cfe3d4', borderRadius: '12px', background: '#f5fbf6' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <h2 style={{ margin: 0, color: '#1a5a38', fontSize: '18px' }}>
                Admin තහවුරු කර Pharmacy වෙත එවූ අමුද්‍රව්‍ය
              </h2>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('ingredients');
                  setSearchTerm('');
                }}
                style={{ padding: '8px 11px', border: '1px solid #cfe3d4', borderRadius: '6px', background: '#fff', color: '#1a5a38', cursor: 'pointer' }}
              >
                අමුද්‍රව්‍ය තොගය බලන්න
              </button>
            </div>
            <div style={{ display: 'grid', gap: '10px' }}>
              {verifiedDeliverySummaryViews.map(({
                group,
                request,
                recipe,
                estimate,
                medicineQuantity,
                isCompleted
              }) => {
                const medicineName =
                  recipe?.medicineName ||
                  request?.pharmacyProduction?.itemName ||
                  request?.productionEstimate?.medicineName ||
                  request?.itemName ||
                  'ඖෂධ ඉල්ලීම';
                return (
                  <article key={group.id} style={{ padding: '12px', border: '1px solid #dce8df', borderRadius: '8px', background: '#fff' }}>
                    <strong style={{ color: '#203b2a' }}>{medicineName}</strong>
                    <small style={{ display: 'block', marginTop: '3px', color: '#64748b' }}>
                      Suppliers: {group.supplierNames.sort((left, right) => left.localeCompare(right)).join(', ')} · අවසන් භාරදුන් දිනය: {group.deliveredDate || '—'} · පරිපාලක තහවුරු කළ දිනය: {formatInventoryDateTime(group.verifiedAt)}
                    </small>
                    <ul style={{ margin: '7px 0 0', paddingLeft: '20px', color: '#166534' }}>
                      {group.ingredients.map((ingredient, index) => (
                        <li key={`${ingredient.name}-${ingredient.unit}-${index}`}>
                          {ingredient.name}: {ingredient.quantity} {ingredient.unit}
                        </li>
                      ))}
                    </ul>
                    <div style={{ marginTop: '9px', padding: '8px 10px', borderRadius: '6px', background: '#f0fdf4', color: '#166534', fontWeight: '600', fontSize: '13px' }}>
                      {recipe
                        ? `${isCompleted ? 'නිෂ්පාදනය කළ ඖෂධ ප්‍රමාණය' : 'මෙම අමුද්‍රව්‍ය වලින් නිෂ්පාදනය කළ හැකි ඖෂධ ප්‍රමාණය'}: ${medicineQuantity} ${recipe.packageType || ''}`
                        : 'වට්ටෝරුව ලබාගත නොහැකි නිසා ඖෂධ ප්‍රමාණය ගණනය කළ නොහැක.'}
                      {estimate?.limitingIngredient && !isCompleted &&
                        ` · සීමාකාරී අමුද්‍රව්‍යය: ${estimate.limitingIngredient}`}
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        )}

        {productionTaskViews.length > 0 && (
          <section style={{ margin: '18px 0', padding: '18px', border: '1px solid #cfe3d4', borderRadius: '12px', background: '#f5fbf6' }}>
            <h2 style={{ margin: '0 0 12px', color: '#1a5a38', fontSize: '18px' }}>
              අමුද්‍රව්‍ය භාවිතා කර ඖෂධ නිෂ්පාදනය කර තොගයට එක් කරන්න
            </h2>
            <div style={{ display: 'grid', gap: '12px' }}>
              {productionTaskViews.map(({
                request,
                production,
                recipe,
                estimate,
                maxQuantity,
                remainingQuantity,
                totalProducedQuantity,
                dueDate
              }) => (
                <article key={request.id} style={{ padding: '14px', border: '1px solid #dce8df', borderRadius: '9px', background: '#fff' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
                    <strong style={{ color: '#203b2a' }}>
                      {production.itemCode && `${production.itemCode} · `}
                      {production.itemName || request.itemName}
                      {production.packageUnit && ` · ${BOTTLE_STOCK_UNITS.find((unit) => unit.key === production.packageUnit)?.label || production.packageUnit}`}
                    </strong>
                    <span style={{ color: dueDate && dueDate.getTime() < Date.now() ? '#b91c1c' : '#64748b', fontSize: '12px' }}>
                      නිෂ්පාදන අවසන් කළ යුතු වේලාව (පැය 24): {dueDate && !Number.isNaN(dueDate.getTime())
                        ? dueDate.toLocaleString()
                        : 'වේලාව සකසා නැත'}
                    </span>
                  </div>
                  <p style={{ margin: '7px 0', color: '#475569', fontSize: '13px' }}>
                    ඉල්ලූ ප්‍රමාණය: {production.expectedQuantity} · දැනට නිෂ්පාදනය කළ: {totalProducedQuantity} · ඉතිරි ප්‍රමාණය: {remainingQuantity} · දැන් කළ හැකි උපරිමය: {maxQuantity}
                  </p>
                  {estimate?.limitingIngredient && (
                    <small style={{ display: 'block', marginBottom: '8px', color: '#64748b' }}>
                      සීමාකාරී අමුද්‍රව්‍යය: {estimate.limitingIngredient}
                    </small>
                  )}
                  {!recipe ? (
                    <p role="alert" style={{ margin: 0, color: '#b91c1c', fontSize: '13px' }}>
                      මෙම ඉල්ලීමට අදාළ වට්ටෝරුව ලබාගත නොහැක. Admin වෙත දැනුම් දෙන්න.
                    </p>
                  ) : maxQuantity <= 0 ? (
                    <p style={{ margin: 0, color: '#b45309', fontSize: '13px' }}>
                      නිෂ්පාදනයට අවශ්‍ය අමුද්‍රව්‍ය ප්‍රමාණවත් නොවේ.
                    </p>
                  ) : (
                    <form
                      onSubmit={(event) => handleCompleteProduction(event, request)}
                      style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px', alignItems: 'end', marginTop: '10px' }}
                    >
                      <label style={{ fontSize: '12px', fontWeight: '600', color: '#334155' }}>
                        නිෂ්පාදනය කළ ප්‍රමාණය (අවශ්‍ය නම් වෙනස් කරන්න)
                        <input
                          key={`${request.id}-${maxQuantity}`}
                          type="number"
                          name="producedQuantity"
                          min="1"
                          max={maxQuantity}
                          step="1"
                          defaultValue={String(maxQuantity)}
                          required
                          disabled={submittingProductionId === request.id}
                          style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: '4px', padding: '9px', border: '1px solid #d5ded7', borderRadius: '6px' }}
                        />
                      </label>
                      <label style={{ fontSize: '12px', fontWeight: '600', color: '#334155' }}>
                        නිෂ්පාදිත ඖෂධයේ කල් ඉකුත් වන දිනය
                        <input
                          type="date"
                          name="expiryDate"
                          min={currentDateValue}
                          required
                          disabled={submittingProductionId === request.id}
                          style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: '4px', padding: '9px', border: '1px solid #d5ded7', borderRadius: '6px' }}
                        />
                      </label>
                      <button
                        type="submit"
                        disabled={submittingProductionId === request.id}
                        style={{ padding: '10px 12px', border: 0, borderRadius: '6px', background: '#1a5a38', color: '#fff', fontWeight: '600', cursor: 'pointer' }}
                      >
                        {submittingProductionId === request.id ? 'සුරකිමින්...' : 'නිෂ්පාදනය තොගයට එක් කරන්න'}
                      </button>
                    </form>
                  )}
                </article>
              ))}
            </div>
          </section>
        )}

        {lowStockItems.length > 0 && (
          <div
            role="alert"
            aria-live="polite"
            style={{ margin: '12px 30px 0', padding: '14px 18px', background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: '12px', color: '#9a3412' }}
          >
            <strong>අවම තොග දැනුම්දීම ({lowStockItems.length})</strong>
            <p style={{ margin: '6px 0 10px' }}>
              {lowStockItems.map((item) => `${item.name}: ${item.quantity} ${item.unit}`).join(' · ')}
            </p>
            <button
              type="button"
              onClick={() => navigate('/pharmacy/low-stock')}
              style={{ border: 0, background: 'transparent', color: '#137333', cursor: 'pointer', fontWeight: 'bold', padding: 0 }}
            >
              අඩු තොග ලැයිස්තුව බලන්න
            </button>
          </div>
        )}

        <div className="content-inner" style={{ padding: '20px 30px' }}>
          <div style={{ background: '#fff', borderRadius: '16px', padding: '25px', border: '1px solid #f0eae1', boxShadow: '0 4px 12px rgba(0,0,0,0.02)' }}>
            
            <div role="tablist" aria-label="තොග වර්ගය" style={{ display: 'flex', gap: '10px', marginBottom: '20px' }}>
              <button type="button" role="tab" aria-selected={activeTab === 'medicines'} onClick={() => { setActiveTab('medicines'); setSearchTerm(''); }} style={{ border: 0, borderRadius: '8px', padding: '10px 16px', cursor: 'pointer', fontWeight: 'bold', background: activeTab === 'medicines' ? '#1a5a38' : '#f3ede2', color: activeTab === 'medicines' ? '#fff' : '#4a3f35' }}>ඖෂධ</button>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '15px', marginBottom: '25px' }}>
              <h3 style={{ margin: 0, color: '#2c221e', fontSize: '17px', display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 'bold' }}>
                <span style={{ color: '#1a5a38', fontWeight: 'bold' }}>|</span> {activeTab === 'medicines' ? 'ඖෂධ තොගය' : 'අමුද්‍රව්‍ය තොගය'}
              </h3>

              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', background: '#fcfaf7', padding: '8px 15px', borderRadius: '12px', border: '1px solid #e9e2d5', width: '280px' }}>
                <span style={{ color: '#a0aec0', fontSize: '14px' }}>🔍</span>
                <input 
                  type="text" 
                  placeholder={activeTab === 'medicines' ? 'ඖෂධ සොයන්න...' : 'අමුද්‍රව්‍ය සොයන්න...'}
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  style={{ border: 'none', outline: 'none', width: '100%', fontSize: '13px', background: 'transparent', color: '#2c221e' }}
                />
              </div>
            </div>

            {activeTab === 'medicines' && loading ? (
              <p style={{ textAlign: 'center', padding: '40px', color: '#718096' }}>දත්ත ලබා ගනිමින්...</p>
            ) : activeTab === 'medicines' && filteredInventory.length > 0 ? (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                  <thead>
                    <tr style={{ borderBottom: '2px solid #f0eae1', color: '#718096', fontSize: '13px', background: '#fcfaf7' }}>
                      <th style={{ padding: '14px 12px' }}>අංකය</th>
                      <th style={{ padding: '14px 12px' }}>ඖෂධයේ නම</th>
                      <th style={{ padding: '14px 12px' }}>ඒකකය</th>
                      <th style={{ padding: '14px 12px' }}>ඉතිරි ප්‍රමාණය</th>
                      <th style={{ padding: '14px 12px' }}>කල් ඉකුත් වන දිනය</th>
                      <th style={{ padding: '14px 12px' }}>තත්ත්වය</th>
                      <th style={{ padding: '14px 12px', textAlign: 'center' }}>ක්‍රියාමාර්ග</th>
                    </tr>
                  </thead>
                  <tbody>
                    {inventoryRows.map(({ item, stockRow }) => {
                        const todayUsage = todaysUsage[item.name?.trim()];
                        const todayUsed = stockRow.packageUnit
                          ? todayUsage?.byUnit?.[stockRow.packageUnit] || 0
                          : todayUsage?.total || 0;
                        const isLow = isLowStock({ quantity: stockRow.quantity, minLevel: item.minLevel });

                        return (
                        <tr key={`${item.id}-${stockRow.key}`} style={{ borderBottom: '1px solid #f2ede4', fontSize: '14px' }}>
                          <td style={{ padding: '16px 12px', color: '#5c4a42', fontWeight: '600' }}>
                            {getInventoryItemCodeForStockRow(item, stockRow) || '...'}
                          </td>
                          <td style={{ padding: '16px 12px', fontWeight: '600', color: '#2c221e', verticalAlign: 'middle' }}>
                            {item.name}
                            {todayUsed > 0 && (
                              <div style={{ fontSize: '11px', color: '#d97706', marginTop: '4px', fontWeight: 'normal' }}>
                                ⚡ අද නිකුත් කළ ප්‍රමාණය: <strong>{todayUsed} {stockRow.unit}</strong>
                              </div>
                            )}
                          </td>
                          <td style={{ padding: '16px 12px', color: '#5c4a42', verticalAlign: 'middle' }}>
                            {stockRow.unit}
                          </td>
                          <td style={{ padding: '16px 12px', fontWeight: 'bold', color: isLow ? '#b91c1c' : '#2c221e', verticalAlign: 'middle' }}>
                            {stockRow.quantity}
                          </td>
                          <td style={{ padding: '16px 12px', color: '#5c4a42', verticalAlign: 'middle' }}>
                            {(stockRow.packageUnit && item.packageExpiryDates?.[stockRow.packageUnit]) ||
                              item.expiryDate ||
                              '—'}
                          </td>
                          <td style={{ padding: '16px 12px', verticalAlign: 'middle' }}>
                            <span style={{ 
                              padding: '5px 12px', 
                              borderRadius: '20px', 
                              fontSize: '11px', 
                              fontWeight: '600',
                              background: isLow ? '#fee2e2' : '#ecfdf5',
                              color: isLow ? '#991b1b' : '#065f46',
                              display: 'inline-block'
                            }}>
                              {isLow ? 'තොගය අඩුයි' : 'තොගයේ ඇත'}
                            </span>
                          </td>
                          <td style={{ padding: '16px 12px', textAlign: 'center', verticalAlign: 'middle' }}>
                            <div style={{ display: 'flex', justifyContent: 'center', gap: '6px' }}>
                              <button 
                                onClick={() => handleOpenEditModal(item)}
                                style={{ background: '#f3ede2', border: 'none', padding: '6px 14px', borderRadius: '8px', cursor: 'pointer', fontSize: '12px', color: '#4a3f35', fontWeight: '600' }}
                              >
                                යාවත්කාලීන කරන්න
                              </button>
                              <button 
                                onClick={() => handleDelete(item.id)}
                                style={{ background: '#fee2e2', border: 'none', padding: '6px 10px', borderRadius: '8px', cursor: 'pointer', fontSize: '12px', color: '#991b1b' }}
                                title="මකන්න"
                              >
                                🗑️
                              </button>
                            </div>
                          </td>
                        </tr>
                        );
                    })}
                  </tbody>
                </table>
              </div>
            ) : activeTab === 'medicines' ? (
              <p style={{ textAlign: 'center', padding: '40px', color: '#718096' }}>තොගයේ ඖෂධ හමු නොවීය.</p>
            ) : filteredIngredients.length > 0 ? (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                  <thead>
                    <tr style={{ borderBottom: '2px solid #f0eae1', color: '#718096', fontSize: '13px', background: '#fcfaf7' }}>
                      <th style={{ padding: '14px 12px' }}>අංකය</th>
                      <th style={{ padding: '14px 12px' }}>අමුද්‍රව්‍යයේ නම</th>
                      <th style={{ padding: '14px 12px' }}>ඒකකය</th>
                      <th style={{ padding: '14px 12px' }}>ඉතිරි ප්‍රමාණය</th>
                      <th style={{ padding: '14px 12px' }}>තත්ත්වය</th>
                      <th style={{ padding: '14px 12px', textAlign: 'center' }}>ක්‍රියාමාර්ග</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredIngredients.map((item) => {
                      const lowStock = isLowStock(item);
                      return (
                        <tr key={item.id} style={{ borderBottom: '1px solid #f2ede4', fontSize: '14px' }}>
                          <td style={{ padding: '16px 12px', color: '#5c4a42', fontWeight: '600' }}>{item.itemCode}</td>
                          <td style={{ padding: '16px 12px', fontWeight: '600', color: '#2c221e' }}>{item.name}</td>
                          <td style={{ padding: '16px 12px', color: '#5c4a42' }}>{item.unit || 'ඒකක'}</td>
                          <td style={{ padding: '16px 12px', fontWeight: 'bold', color: lowStock ? '#b91c1c' : '#2c221e' }}>{getInventoryQuantity(item)}</td>
                          <td style={{ padding: '16px 12px' }}>
                            <span style={{ padding: '5px 12px', borderRadius: '20px', fontSize: '11px', fontWeight: '600', background: lowStock ? '#fee2e2' : '#ecfdf5', color: lowStock ? '#991b1b' : '#065f46' }}>
                              {lowStock ? 'තොගය අඩුයි' : 'තොගයේ ඇත'}
                            </span>
                          </td>
                          <td style={{ padding: '16px 12px', textAlign: 'center' }}>
                            <button type="button" onClick={() => handleOpenIngredientModal(item)} style={{ background: '#f3ede2', border: 'none', padding: '6px 12px', borderRadius: '8px', cursor: 'pointer', color: '#4a3f35', fontWeight: '600', marginRight: '6px' }}>යාවත්කාලීන කරන්න</button>
                            {lowStock && (
                              <button
                                type="button"
                                onClick={() => handleOpenIngredientSupplyRequest(item)}
                                style={{ background: '#1a5a38', border: 'none', padding: '6px 12px', borderRadius: '8px', cursor: 'pointer', color: '#fff', fontWeight: '600', marginRight: '6px' }}
                              >
                                සැපයුම් ඉල්ලීම
                              </button>
                            )}
                            <button type="button" onClick={() => handleDeleteIngredient(item.id)} style={{ background: '#fee2e2', border: 'none', padding: '6px 10px', borderRadius: '8px', cursor: 'pointer', color: '#991b1b' }} aria-label={`${item.name} මකන්න`}>🗑️</button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p style={{ textAlign: 'center', padding: '40px', color: '#718096' }}>තොගයේ අමුද්‍රව්‍ය හමු නොවීය.</p>
            )}

          </div>
        </div>
      </main>

      {/* Modal Popup */}
      {showModal && (
        <div style={{ position: 'fixed', top: 0, left: 0, width: '100%', height: '100%', background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div style={{ background: '#fff', padding: '30px', borderRadius: '16px', width: '440px', maxWidth: '90%', boxShadow: '0 15px 30px rgba(0,0,0,0.15)', maxHeight: '90vh', overflowY: 'auto' }}>
            <h3 style={{ margin: '0 0 20px 0', color: '#1a5a38', fontSize: '18px', fontWeight: 'bold' }}>
              {isEditing ? 'ඖෂධ තොරතුරු යාවත්කාලීන කරන්න' : 'නව ආයුර්වේද ඖෂධයක් එක් කරන්න'}
            </h3>
            
            <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <label style={{ fontSize: '12px', fontWeight: 'bold', color: '#4a3f35', display: 'block', marginBottom: '5px' }}>ඖෂධයේ නම</label>
                <select 
                  value={medName} 
                  onChange={(e) => {
                    const nextName = e.target.value;
                    setMedName(nextName);
                    setIngredients(getInventoryIngredients({ name: nextName }));
                    if (isBottleMedicine(nextName)) {
                      setBottleStock({ ...BOTTLE_STOCK_DEFAULTS });
                    }
                  }}
                  required 
                  style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '13px', background: '#fff' }}
                >
                  {AYURVEDIC_MEDICINES.map((med, idx) => (
                    <option key={idx} value={med}>{med}</option>
                  ))}
                </select>
              </div>

              <div>
                <label style={{ fontSize: '12px', fontWeight: 'bold', color: '#4a3f35', display: 'block', marginBottom: '5px' }}>වර්ගය</label>
                <input 
                  type="text" 
                  value={category} 
                  onChange={(e) => setCategory(e.target.value)} 
                  placeholder="උදා: පෙති / සිරප්"
                  style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '13px' }} 
                />
              </div>

              <div>
                <label style={{ fontSize: '12px', fontWeight: 'bold', color: '#4a3f35', display: 'block', marginBottom: '5px' }}>අමුද්‍රව්‍ය</label>
                <textarea
                  value={ingredients}
                  onChange={(e) => setIngredients(e.target.value)}
                  placeholder={'එක් පේළියකට එක් අමුද්‍රව්‍යයක් ලියන්න\nඋදා: අරළු\nබුළු\nනෙල්ලි'}
                  rows={3}
                  style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '13px', resize: 'vertical' }}
                />
              </div>

              {isBottleMedicine(medName) ? (
                <div>
                  <label style={{ fontSize: '12px', fontWeight: 'bold', color: '#4a3f35', display: 'block', marginBottom: '8px' }}>බෝතල් වර්ගය අනුව තොගය</label>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                    {BOTTLE_STOCK_UNITS.map(({ key, label }) => (
                      <div key={key}>
                        <label htmlFor={`bottle-stock-${key}`} style={{ fontSize: '12px', color: '#4a3f35', display: 'block', marginBottom: '5px' }}>
                          {label}
                        </label>
                        <input
                          id={`bottle-stock-${key}`}
                          type="number"
                          min="0"
                          step="any"
                          value={bottleStock[key]}
                          onChange={(e) => setBottleStock((previous) => ({
                            ...previous,
                            [key]: e.target.value
                          }))}
                          required
                          style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '13px' }}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <>
                  <div style={{ display: 'flex', gap: '10px' }}>
                    <div style={{ flex: 1 }}>
                      <label style={{ fontSize: '12px', fontWeight: 'bold', color: '#4a3f35', display: 'block', marginBottom: '5px' }}>ප්‍රමාණය</label>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={quantity}
                        onChange={(e) => setQuantity(e.target.value)}
                        required
                        style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '13px' }}
                      />
                    </div>
                    <div style={{ flex: 1 }}>
                      <label style={{ fontSize: '12px', fontWeight: 'bold', color: '#4a3f35', display: 'block', marginBottom: '5px' }}>ඒකකය</label>
                      <input
                        type="text"
                        value={unit}
                        onChange={(e) => setUnit(e.target.value)}
                        placeholder="උදා: පෙති, බෝතල්"
                        required
                        style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '13px' }}
                      />
                    </div>
                  </div>

                  {isBottleUnit(unit) && (
                    <div>
                      <label style={{ fontSize: '12px', fontWeight: 'bold', color: '#4a3f35', display: 'block', marginBottom: '5px' }}>එක් බෝතලයක පරිමාව (mL)</label>
                      <input
                        type="number"
                        min="0.01"
                        step="any"
                        value={volumePerBottleMl}
                        onChange={(e) => setVolumePerBottleMl(e.target.value)}
                        placeholder="උදා: 450"
                        required
                        style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '13px' }}
                      />
                      <small style={{ display: 'block', marginTop: '5px', color: '#718096' }}>
                        බෝතලයේ ලේබලයේ ඇති mL අගය ඇතුළත් කරන්න. ඉතිරි තොගය පද්ධතිය ස්වයංක්‍රීයව ගණනය කරයි.
                      </small>
                    </div>
                  )}
                </>
              )}

              <div>
                <label style={{ fontSize: '12px', fontWeight: 'bold', color: '#4a3f35', display: 'block', marginBottom: '5px' }}>සාමාන්‍ය මාත්‍රා විකල්පය</label>
                <select 
                  value={dosageOption} 
                  onChange={(e) => setDosageOption(e.target.value)} 
                  style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '13px', background: '#fff' }}
                >
                  <option value="">-- මාත්‍රා විකල්පයක් තෝරන්න --</option>
                  {DOSAGE_OPTIONS.map((opt, idx) => (
                    <option key={idx} value={opt}>{opt}</option>
                  ))}
                </select>
              </div>

              <div>
                <label style={{ fontSize: '12px', fontWeight: 'bold', color: '#4a3f35', display: 'block' }}>අවම තොග මට්ටම (දැනුම්දීම් සඳහා)</label>
                <input 
                  type="number" 
                  min={DEFAULT_INVENTORY_THRESHOLD}
                  value={minLevel} 
                  onChange={(e) => setMinLevel(e.target.value)} 
                  placeholder={String(DEFAULT_INVENTORY_THRESHOLD)} 
                  style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '13px' }} 
                />
              </div>

              <div style={{ display: 'flex', gap: '10px', marginTop: '15px' }}>
                <button 
                  type="button" 
                  onClick={() => setShowModal(false)} 
                  style={{ flex: 1, background: '#f3ede2', border: 'none', padding: '10px', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer', color: '#5c4a42' }}
                >
                  අවලංගු කරන්න
                </button>
                <button 
                  type="submit" 
                  style={{ flex: 1, background: '#1a5a38', color: '#fff', border: 'none', padding: '10px', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer' }}
                >
                  සුරකින්න
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {showIngredientModal && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div style={{ background: '#fff', padding: '30px', borderRadius: '16px', width: '440px', maxWidth: '90%', boxShadow: '0 15px 30px rgba(0,0,0,0.15)' }}>
            <h3 style={{ margin: '0 0 20px', color: '#1a5a38', fontSize: '18px', fontWeight: 'bold' }}>
              {editingIngredientId ? 'අමුද්‍රව්‍ය තොරතුරු යාවත්කාලීන කරන්න' : 'නව අමුද්‍රව්‍යයක් එක් කරන්න'}
            </h3>
            <form onSubmit={handleIngredientSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <label style={{ fontSize: '12px', fontWeight: 'bold', color: '#4a3f35' }}>
                අමුද්‍රව්‍යයේ නම
                <input value={ingredientName} onChange={(e) => setIngredientName(e.target.value)} required style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: '5px', padding: '10px', borderRadius: '8px', border: '1px solid #e2e8f0' }} />
              </label>
              <div style={{ display: 'flex', gap: '10px' }}>
                <label style={{ flex: 1, fontSize: '12px', fontWeight: 'bold', color: '#4a3f35' }}>
                  ප්‍රමාණය
                  <input type="number" min="0" step="any" value={ingredientQuantity} onChange={(e) => setIngredientQuantity(e.target.value)} required style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: '5px', padding: '10px', borderRadius: '8px', border: '1px solid #e2e8f0' }} />
                </label>
                <label style={{ flex: 1, fontSize: '12px', fontWeight: 'bold', color: '#4a3f35' }}>
                  ඒකකය
                  <input value={ingredientUnit} onChange={(e) => setIngredientUnit(e.target.value)} placeholder="උදා: ග්‍රෑම්, කිලෝ" required style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: '5px', padding: '10px', borderRadius: '8px', border: '1px solid #e2e8f0' }} />
                </label>
              </div>
              <label style={{ fontSize: '12px', fontWeight: 'bold', color: '#4a3f35' }}>
                අවම තොග මට්ටම
                <input type="number" min={DEFAULT_INVENTORY_THRESHOLD} step="any" value={ingredientMinLevel} onChange={(e) => setIngredientMinLevel(e.target.value)} required style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: '5px', padding: '10px', borderRadius: '8px', border: '1px solid #e2e8f0' }} />
              </label>
              <div style={{ display: 'flex', gap: '10px', marginTop: '10px' }}>
                <button type="button" onClick={() => setShowIngredientModal(false)} style={{ flex: 1, background: '#f3ede2', border: 'none', padding: '10px', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer', color: '#5c4a42' }}>අවලංගු කරන්න</button>
                <button type="submit" style={{ flex: 1, background: '#1a5a38', color: '#fff', border: 'none', padding: '10px', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer' }}>සුරකින්න</button>
              </div>
            </form>
          </div>
        </div>
      )}
      {showIngredientSupplyRequestModal && ingredientSupplyRequestItem && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div style={{ background: '#fff', padding: '30px', borderRadius: '16px', width: '440px', maxWidth: '90%', boxShadow: '0 15px 30px rgba(0,0,0,0.15)' }}>
            <h3 style={{ margin: '0 0 12px', color: '#1a5a38', fontSize: '18px', fontWeight: 'bold' }}>
              {ingredientSupplyRequestItem.name} සඳහා සැපයුම් ඉල්ලීම
            </h3>
            <p style={{ margin: '0 0 18px', color: '#64748b', fontSize: '13px' }}>
              දැනට තොගය: {getInventoryQuantity(ingredientSupplyRequestItem)} {ingredientSupplyRequestItem.unit || 'ඒකක'}
            </p>
            <form onSubmit={handleIngredientSupplyRequest} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <label style={{ fontSize: '12px', fontWeight: 'bold', color: '#4a3f35' }}>
                සැපයුම්කරුගෙන් ඉල්ලන ප්‍රමාණය ({ingredientSupplyRequestItem.unit || 'ඒකක'})
                <input
                  type="number"
                  min="0.01"
                  step="any"
                  value={ingredientSupplyRequestQuantity}
                  onChange={(event) => setIngredientSupplyRequestQuantity(event.target.value)}
                  required
                  style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: '5px', padding: '10px', borderRadius: '8px', border: '1px solid #e2e8f0' }}
                />
              </label>
              <small style={{ color: '#64748b' }}>
                Admin වෙත මෙම ප්‍රමාණය යවා, වට්ටෝරුව අනුව සෑදිය හැකි ඖෂධ ප්‍රමාණය ගණනය කළ හැක.
              </small>
              <div style={{ display: 'flex', gap: '10px', marginTop: '8px' }}>
                <button
                  type="button"
                  onClick={() => setShowIngredientSupplyRequestModal(false)}
                  disabled={submittingIngredientSupplyRequest}
                  style={{ flex: 1, background: '#f3ede2', border: 'none', padding: '10px', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer', color: '#5c4a42' }}
                >
                  අවලංගු කරන්න
                </button>
                <button
                  type="submit"
                  disabled={submittingIngredientSupplyRequest}
                  style={{ flex: 1, background: '#1a5a38', color: '#fff', border: 'none', padding: '10px', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer' }}
                >
                  {submittingIngredientSupplyRequest ? 'යවමින්...' : 'Admin වෙත යවන්න'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}