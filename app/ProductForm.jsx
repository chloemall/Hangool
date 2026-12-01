// screens/ProductForm.jsx
import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  Image,
  Modal,
  ScrollView,
  ActivityIndicator,
  Alert,
  Platform,
  KeyboardAvoidingView,
  Switch,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ref, uploadBytesResumable, getDownloadURL, deleteObject } from 'firebase/storage';
import {
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  getDoc,
  getDocs,
  collection,
  query,
  where,
  serverTimestamp,
} from 'firebase/firestore';
import { db, storage } from '../firebase';

// ----- Categories & Subcategories (with Watches) -----
const CATEGORY_SUBCATEGORY_MAP = {
  Footware: ['Sneakers', 'Crocks', 'Slides', 'Official', 'Boots'],
  Trousers: ['Jeans', 'Sweats', 'Official Trousers', 'Chinos'],
  Sets: ['Shorts Set', 'Jeans Set', 'Sweats Set', 'Summer Set'],
  Tracksuits: [],
  Hoodies: ['Zipper', 'Sweaters'],
  Bags: ['Back Pack', 'Duffle Bag', 'Suitcase', 'Long Wallet', 'Wallet', 'Clutch', 'Man Purse', 'Shoulder Bag'],
  Flannels: [''],
  Scarfs: [''],
  Suits: [''],
  Chains: ['Gold', 'Silver', 'Platinum', 'Fashion'],
  Headwear: ['Caps', 'Bucket Hats', 'Marvins'],
  Tops: ['T-Shirts', 'Summer Shirts', 'Denim Shirts', 'Leather Shirts', 'Official Shirts', 'Singlets', 'Casual Shirts', 'Crop Tops', 'Polo Shirts', 'Jersey'],
  Belts: ['Leather Belts', 'Fabric Belts', 'Chain Belts'],
  Underwears: ['Boxers', 'Briefs', 'Trunks'],
  Glasses: ['Sunglasses', 'Optical', 'Blue Light'],
  Shorts: ['denim', 'sweat', 'summer'],
  Jackets: ['Leather', 'Denim', 'Puff Jacket', 'Half Jacket', 'Woolen', 'Leather Jackets', 'College'],
  Sweater: ['Sweat Shirt', 'Sweater'],
  Watches: ['Analog', 'Digital', 'Smart', 'Luxury', 'Sports', 'Fashion', 'Automatic', 'Chronograph'],
};
const CATEGORIES = Object.keys(CATEGORY_SUBCATEGORY_MAP);

const BRANDS = [
  'Amateur', 'Black Icon', 'Jordan', '- Story', 'Jeans', '- Marc Buchanan', 'Giovanni Vittori',
  'Saint Laurent', 'flannels', 'Vintage', 'Versece', 'Diesel', 'Fendi', 'Adidas', 'Naked Wolfe',
  'Converse', 'Nila', 'MSCHF', 'Timberland', 'Castus Jack', 'Channel', 'Valentino', 'Range',
  'Bilionare', 'Celine', 'Wecome Back', 'Four castus', 'Trend Studio', 'House of Errors',
  'Philip Plain', 'House of Errord', 'Palm Angel', 'Syna', 'New Wave', 'Greengungshi', 'LLF',
  'AZ', 'Peaceminusone', 'Abstract', 'Gallery Dept', 'Bape', 'Severs', 'Capital Man',
  'mac Donald', 'essential', 'Three Hundred', 'Lost', ' Fear of God', 'Loewe', 'Who decides war',
  'Arc teryx', 'Armani Exchange', 'Supreme', 'Who Decides Who', 'Hugo Boss', 'Hellstar',
  'Ambition Espect', 'Mijko', 'Trythmclub', 'Fair Focus', 'Oreeta', 'Stussy', 'Fashion',
  'Carhartt', 'Ami Paris', 'Amiri', 'Art the Master', 'Archemaster', 'Balenciaga', 'Balmain',
  'calvin klein', 'Billionaire', 'Birkenstock', 'Blackpills', 'Bottega Veneta', 'Broken Planet',
  'Burberry', 'California', 'Cartier', 'Casablanca', 'Champion', 'Choppers', 'Christian Dior',
  'Christian Louboutin', 'Chrome Hearts', 'Cortez', 'Cpsp', 'Dolce & Gabbana', 'Dsquared2',
  'Emporio Armani', 'Fendi', 'Fendi Roma', 'Ferragamo', 'Graffiti', 'Givenchy', 'Gucci',
  'High Fashion', 'Hermès', 'Kenzo Paris', 'BVLGARI', 'Mayback', 'Lacoste', 'Lanvin',
  'Lawfoo Blessings', 'Louis Vuitton', 'Louboutin Louis', 'Loro Piana', 'Lululemon', 'Maison',
  'Mastermind', 'Marni', 'Miu Miu', 'Moncler', 'Mschf', 'New Balance', 'Nike', 'Niko',
  'Off-White', 'Onsevenine', 'Ordinary', 'Prada', 'Pushmonkey', 'Philipp Plein', 'Rage', 'Raw',
  'Rhude', 'Rick Owens', 'Reebok', 'Represent Heavy', 'Saint Seiya', 'Saucony', 'Streetwear',
  'Tommy Hilfiger', 'Tory Burch', 'Vetements', 'Versace', 'Waao', 'Zara', 'Alo', 'Asics',
  'Jw Anderson', 'Goodbrand', 'Mischief', 'Saint Tears', 'Purple', 'Kenvibe', 'Icecream',
  'Chroheart', 'Denin Levie', 'Denim tears', 'Bosozo', 'Supeeon', 'WW&JJ', 'Drew', 'Trapstar',
  'MachlofCity', 'Running Cheetahs', 'Zegna', 'Goyard', 'Stefano Ricci',
  // Watch brands
  'Rolex', 'Omega', 'Casio', 'Seiko', 'Apple', 'Samsung', 'G-Shock', 'Fossil', 'Tag Heuer', 'Breitling',
];

// ==================== HELPERS ====================
const uploadFileToStorage = async (uri, fileName, folder, mimeType) => {
  const storageRef = ref(storage, `${folder}/${fileName}`);
  const response = await fetch(uri);
  const blob = await response.blob();
  const uploadTask = uploadBytesResumable(storageRef, blob, {
    contentType: mimeType || 'application/octet-stream',
  });
  await new Promise((resolve, reject) => {
    uploadTask.on('state_changed', null, reject, () => resolve());
  });
  return await getDownloadURL(storageRef);
};

const emptyVariant = () => ({ size: '', color: '', quantity: 0, kilimaniStock: 0, imentiStock: 0 });

// ==================== UI PRIMITIVES ====================
const Field = ({ label, children, extra, required }) => (
  <View style={{ marginBottom: 12 }}>
    <Text style={styles.fieldLabel}>
      {label}
      {required ? <Text style={{ color: '#dc2626' }}> *</Text> : null}
    </Text>
    {children}
    {extra ? <Text style={styles.fieldExtra}>{extra}</Text> : null}
  </View>
);

const StyledInput = ({ value, onChangeText, placeholder, keyboardType, editable = true, multiline, rows = 1 }) => (
  <TextInput
    style={[
      styles.input,
      multiline && { height: 24 * rows, textAlignVertical: 'top' },
      !editable && { backgroundColor: '#f1f5f9', color: '#94a3b8' },
    ]}
    value={value}
    onChangeText={onChangeText}
    placeholder={placeholder}
    placeholderTextColor="#94a3b8"
    keyboardType={keyboardType || 'default'}
    editable={editable}
    multiline={multiline}
    autoCapitalize="none"
  />
);

const SelectField = ({ label, value, display, onSelect, options, placeholder = 'Select', required, extra, disabled }) => {
  const [open, setOpen] = useState(false);
  const displayText = display || value || placeholder;
  return (
    <Field label={label} extra={extra} required={required}>
      <TouchableOpacity
        style={[styles.input, styles.selectRow, disabled && { opacity: 0.5 }]}
        onPress={() => !disabled && setOpen(true)}
        activeOpacity={0.7}
        disabled={disabled}
      >
        <Text
          style={[styles.selectText, { color: value && value !== '' ? '#0f172a' : '#94a3b8' }]}
          numberOfLines={1}
        >
          {displayText}
        </Text>
        <Feather name="chevron-down" size={14} color="#94a3b8" />
      </TouchableOpacity>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <TouchableOpacity style={styles.modalOverlay} activeOpacity={1} onPress={() => setOpen(false)}>
          <View style={styles.pickerCard}>
            <Text style={styles.pickerTitle}>{label}</Text>
            <ScrollView style={{ maxHeight: 400 }}>
              {options.map((opt) => {
                const v = typeof opt === 'string' ? opt : opt.value;
                const l = typeof opt === 'string' ? opt : opt.label;
                return (
                  <TouchableOpacity
                    key={String(v)}
                    style={[styles.pickerOption, value === v && styles.pickerOptionActive]}
                    onPress={() => {
                      onSelect(v);
                      setOpen(false);
                    }}
                  >
                    <Text
                      style={[
                        styles.pickerOptionText,
                        value === v && styles.pickerOptionTextActive,
                      ]}
                      numberOfLines={1}
                    >
                      {l}
                    </Text>
                    {value === v && <Feather name="check" size={16} color="#2563eb" />}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        </TouchableOpacity>
      </Modal>
    </Field>
  );
};

const ImagePickerTile = ({ uri, onPick, onRemove, size = 90 }) => (
  <View style={{ position: 'relative', width: size, height: size, marginRight: 8 }}>
    {uri ? (
      <>
        <Image source={{ uri }} style={{ width: '100%', height: '100%', borderRadius: 8 }} />
        <TouchableOpacity
          onPress={onRemove}
          style={{
            position: 'absolute',
            top: 2,
            right: 2,
            width: 22,
            height: 22,
            borderRadius: 11,
            backgroundColor: 'rgba(0,0,0,0.7)',
            justifyContent: 'center',
            alignItems: 'center',
          }}
        >
          <Feather name="x" size={12} color="#fff" />
        </TouchableOpacity>
      </>
    ) : (
      <TouchableOpacity
        onPress={onPick}
        style={{
          width: '100%',
          height: '100%',
          borderRadius: 8,
          backgroundColor: '#f9fafb',
          borderWidth: 1,
          borderStyle: 'dashed',
          borderColor: '#cbd5e1',
          justifyContent: 'center',
          alignItems: 'center',
        }}
      >
        <Feather name="plus" size={20} color="#64748b" />
        <Text style={{ fontSize: 10, color: '#64748b', marginTop: 4 }}>Upload</Text>
      </TouchableOpacity>
    )}
  </View>
);

// ==================== MAIN COMPONENT ====================
export default function ProductForm({ initialData, onSuccess, onCancel }) {
  const [formData, setFormData] = useState({
    id: initialData?.id || '',
    title: initialData?.title || '',
    brand: initialData?.brand || '',
    price: initialData?.price !== undefined ? String(initialData.price) : '',
    costPrice: initialData?.costPrice !== undefined ? String(initialData.costPrice) : '',
    discount: initialData?.discount !== undefined ? String(initialData.discount) : '',
    category: initialData?.category || '',
    subcategory: initialData?.subcategory || '',
    description: initialData?.description || '',
    location: initialData?.location || '',
  });

  const [variants, setVariants] = useState([]);
  const [selectedStockLocation, setSelectedStockLocation] = useState(initialData ? 'all' : 'warehouse');
  const [subcategoryOptions, setSubcategoryOptions] = useState(
    initialData?.category ? CATEGORY_SUBCATEGORY_MAP[initialData.category] || [] : []
  );

  const [mainImage, setMainImage] = useState(null);
  const [secondaryImages, setSecondaryImages] = useState([]);
  const [videoFile, setVideoFile] = useState(null);

  const [loading, setLoading] = useState(false);
  const [isAutoGenerated, setIsAutoGenerated] = useState(false);
  const [lastGeneratedId, setLastGeneratedId] = useState('');

  // Scan modal
  const [scanModalOpen, setScanModalOpen] = useState(false);
  const [scanBuffer, setScanBuffer] = useState('');

  // ========== DRAFT PERSISTENCE ==========
  const getStorageKey = () =>
    initialData?.id ? `productForm_edit_${initialData.id}` : 'productForm_draft';

  const saveDraft = async () => {
    try {
      const draft = { formValues: formData, variants, selectedStockLocation };
      await AsyncStorage.setItem(getStorageKey(), JSON.stringify(draft));
    } catch {}
  };

  const loadDraft = async () => {
    try {
      const raw = await AsyncStorage.getItem(getStorageKey());
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  };

  const clearDraft = async () => {
    try {
      await AsyncStorage.removeItem(getStorageKey());
    } catch {}
  };

  // Restore draft / initialData on mount
  useEffect(() => {
    (async () => {
      const draft = await loadDraft();
      if (draft?.formValues) {
        setFormData((prev) => ({ ...prev, ...draft.formValues }));
        if (draft.variants?.length) setVariants(draft.variants);
        if (draft.selectedStockLocation) setSelectedStockLocation(draft.selectedStockLocation);
        if (draft.formValues?.category) {
          setSubcategoryOptions(CATEGORY_SUBCATEGORY_MAP[draft.formValues.category] || []);
        }
      } else if (initialData) {
        if (initialData.variants?.length > 0) {
          setVariants(initialData.variants.map((v) => ({ ...v })));
        } else {
          setVariants([
            {
              size: initialData.size || '',
              color:
                initialData.colors && initialData.colors.length > 0
                  ? initialData.colors[0]
                  : '',
              quantity: initialData.quantity || 0,
              kilimaniStock: initialData.kilimaniStock || 0,
              imentiStock: initialData.imentiStock || 0,
            },
          ]);
        }
        if (initialData.image) {
          setMainImage({ uri: initialData.image, isNew: false });
        }
        if (initialData.images?.length) {
          setSecondaryImages(initialData.images.map((url) => ({ uri: url, isNew: false })));
        }
        if (initialData.video) {
          setVideoFile({ uri: initialData.video, isNew: false });
        }
      } else {
        setVariants([emptyVariant()]);
      }
    })();
  }, []);

  // Auto-save draft on changes
  useEffect(() => {
    const t = setTimeout(saveDraft, 500);
    return () => clearTimeout(t);
  }, [formData, variants, selectedStockLocation]);

  // ========== AUTO-GENERATE PRODUCT ID ==========
  const generateProductId = async (category, subcategory) => {
    if (!category) return '';
    const catLetter = category.charAt(0).toUpperCase();
    const subLetter = subcategory && subcategory.length > 0 ? subcategory.charAt(0).toUpperCase() : 'X';
    const prefix = `TDW${catLetter}${subLetter}`;

    const productsRef = collection(db, 'products');
    const q = query(
      productsRef,
      where('productNo', '>=', prefix),
      where('productNo', '<', prefix + 'Z')
    );
    const snapshot = await getDocs(q);

    let maxNum = 0;
    snapshot.forEach((d) => {
      const pn = d.data().productNo || '';
      if (pn.startsWith(prefix)) {
        const n = parseInt(pn.substring(prefix.length), 10);
        if (!isNaN(n) && n > maxNum) maxNum = n;
      }
    });

    let nextNumber = maxNum + 1;
    let candidate = `${prefix}${String(nextNumber).padStart(5, '0')}`;

    // Ensure uniqueness
    while (true) {
      const testSnap = await getDoc(doc(db, 'products', candidate));
      if (!testSnap.exists()) break;
      nextNumber++;
      candidate = `${prefix}${String(nextNumber).padStart(5, '0')}`;
    }
    return candidate;
  };

  useEffect(() => {
    if (initialData) return;
    const category = formData.category;
    if (!category) {
      if (isAutoGenerated) {
        setFormData((p) => ({ ...p, id: '' }));
        setIsAutoGenerated(false);
        setLastGeneratedId('');
      }
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const newId = await generateProductId(category, formData.subcategory || '');
        if (cancelled) return;
        setLastGeneratedId(newId);
        if (!formData.id || (formData.id.startsWith('TDW') && formData.id.length === 11)) {
          setFormData((p) => ({ ...p, id: newId }));
          setIsAutoGenerated(true);
        }
      } catch (error) {
        console.error('Error generating product ID:', error);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formData.category, formData.subcategory, initialData]);

  const handleIdChange = (val) => {
    setFormData((p) => ({ ...p, id: val }));
    if (val !== lastGeneratedId) setIsAutoGenerated(false);
    else setIsAutoGenerated(true);
  };

  // ========== VARIANT HANDLERS ==========
  const addVariant = () => setVariants((prev) => [...prev, emptyVariant()]);

  const removeVariant = (idx) => {
    if (variants.length <= 1) {
      Alert.alert('Notice', 'At least one variant is required.');
      return;
    }
    setVariants((prev) => prev.filter((_, i) => i !== idx));
  };

  const updateVariant = (idx, field, value) => {
    setVariants((prev) => {
      const copy = [...prev];
      copy[idx] = { ...copy[idx], [field]: value };
      return copy;
    });
  };

  // ========== CATEGORY / SUBCATEGORY ==========
  const handleCategoryChange = (value) => {
    setFormData((p) => ({ ...p, category: value, subcategory: '' }));
    const subs = CATEGORY_SUBCATEGORY_MAP[value] || [];
    setSubcategoryOptions(subs);
  };

  // ========== IMAGE PICKERS ==========
  const pickMainImage = async () => {
    try {
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsMultipleSelection: false,
        quality: 0.8,
      });
      if (!res.canceled) {
        const a = res.assets[0];
        setMainImage({
          uri: a.uri,
          fileName: a.fileName || `main_${Date.now()}.jpg`,
          mimeType: a.mimeType || 'image/jpeg',
          isNew: true,
        });
      }
    } catch (e) {
      Alert.alert('Error', String(e.message || e));
    }
  };

  const pickSecondaryImages = async () => {
    try {
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsMultipleSelection: true,
        selectionLimit: 5,
        quality: 0.8,
      });
      if (!res.canceled) {
        const newItems = res.assets.map((a, i) => ({
          uri: a.uri,
          fileName: a.fileName || `secondary_${Date.now()}_${i}.jpg`,
          mimeType: a.mimeType || 'image/jpeg',
          isNew: true,
        }));
        setSecondaryImages((prev) => [...prev, ...newItems]);
      }
    } catch (e) {
      Alert.alert('Error', String(e.message || e));
    }
  };

  const pickVideo = async () => {
    try {
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Videos,
        allowsMultipleSelection: false,
        quality: 1,
      });
      if (!res.canceled) {
        const a = res.assets[0];
        setVideoFile({
          uri: a.uri,
          fileName: a.fileName || `video_${Date.now()}.mp4`,
          mimeType: a.mimeType || 'video/mp4',
          isNew: true,
        });
      }
    } catch (e) {
      Alert.alert('Error', String(e.message || e));
    }
  };

  // ========== SAVE ==========
  const handleSave = async () => {
    // Validate
    if (!formData.id.trim()) return Alert.alert('Required', 'Product Code is required.');
    if (!/^[a-zA-Z0-9_-]+$/.test(formData.id)) {
      return Alert.alert('Invalid', 'Product code: letters, numbers, underscores, hyphens only.');
    }
    if (!formData.title.trim()) return Alert.alert('Required', 'Title is required.');
    if (!formData.costPrice || isNaN(parseFloat(formData.costPrice))) {
      return Alert.alert('Required', 'Buying price is required.');
    }
    if (!formData.price || isNaN(parseFloat(formData.price))) {
      return Alert.alert('Required', 'Selling price is required.');
    }
    if (!formData.category) return Alert.alert('Required', 'Category is required.');

    setLoading(true);
    try {
      const newId = formData.id.trim();
      const originalId = initialData?.id;

      // Duplicate ID check for new or ID-changed products
      if (newId !== originalId) {
        const existing = await getDoc(doc(db, 'products', newId));
        if (existing.exists()) {
          Alert.alert('Duplicate', `Product code "${newId}" already exists.`);
          setLoading(false);
          return;
        }
      }

      // Upload main image
      let mainImageUrl = initialData?.image || null;
      if (mainImage) {
        if (mainImage.isNew) {
          mainImageUrl = await uploadFileToStorage(
            mainImage.uri,
            mainImage.fileName,
            'products',
            mainImage.mimeType
          );
          if (initialData?.image && initialData.image !== mainImageUrl) {
            try {
              await deleteObject(ref(storage, initialData.image));
            } catch {}
          }
        } else {
          mainImageUrl = mainImage.uri;
        }
      } else if (initialData?.image) {
        // Main image removed — keep? Or set to null? Match web: only deleteObject when replaced. Keep as null if removed.
        mainImageUrl = null;
      }

      // Secondary images: keep non-new ones, upload new ones
      const keptSecondaries = secondaryImages.filter((s) => !s.isNew).map((s) => s.uri);
      const newSecondaries = secondaryImages.filter((s) => s.isNew);
      const uploadedSecondaryUrls = [];
      for (const img of newSecondaries) {
        const url = await uploadFileToStorage(img.uri, img.fileName, 'products', img.mimeType);
        uploadedSecondaryUrls.push(url);
      }
      const secondaryImageUrls = [...keptSecondaries, ...uploadedSecondaryUrls];

      // Video
      let videoUrl = initialData?.video || null;
      if (videoFile) {
        if (videoFile.isNew) {
          videoUrl = await uploadFileToStorage(
            videoFile.uri,
            videoFile.fileName,
            'products',
            videoFile.mimeType
          );
          if (initialData?.video && initialData.video !== videoUrl) {
            try {
              await deleteObject(ref(storage, initialData.video));
            } catch {}
          }
        } else {
          videoUrl = videoFile.uri;
        }
      } else if (initialData?.video) {
        videoUrl = null;
      }

      // Totals
      const totalQty = variants.reduce((s, v) => s + (parseInt(v.quantity) || 0), 0);
      const totalKilimani = variants.reduce((s, v) => s + (parseInt(v.kilimaniStock) || 0), 0);
      const totalImenti = variants.reduce((s, v) => s + (parseInt(v.imentiStock) || 0), 0);

      const productData = {
        productNo: newId,
        title: formData.title.trim(),
        brand: formData.brand || '',
        price: parseFloat(formData.price),
        costPrice: parseFloat(formData.costPrice) || 0,
        discount: parseFloat(formData.discount) || 0,
        category: formData.category,
        subcategory: formData.subcategory || '',
        description: formData.description || '',
        location: formData.location || '',
        image: mainImageUrl,
        images: secondaryImageUrls,
        video: videoUrl,
        timestamp: serverTimestamp(),
        variants: variants.map((v) => ({
          size: v.size || '',
          color: v.color || '',
          quantity: parseInt(v.quantity) || 0,
          kilimaniStock: parseInt(v.kilimaniStock) || 0,
          imentiStock: parseInt(v.imentiStock) || 0,
        })),
        quantity: totalQty,
        kilimaniStock: totalKilimani,
        imentiStock: totalImenti,
        size: variants.length === 1 ? variants[0].size || '' : '',
        colors: variants.map((v) => v.color).filter(Boolean),
      };

      if (initialData) {
        if (newId === originalId) {
          await updateDoc(doc(db, 'products', originalId), productData);
          Alert.alert('Success', 'Product updated!');
        } else {
          await setDoc(doc(db, 'products', newId), productData);
          await deleteDoc(doc(db, 'products', originalId));
          Alert.alert('Success', 'Product code changed and saved!');
        }
      } else {
        await setDoc(doc(db, 'products', newId), productData);
        Alert.alert('Success', 'Product created!');
      }

      await clearDraft();
      onSuccess?.();
    } catch (error) {
      console.error('Save error:', error);
      Alert.alert('Error', `Failed to save product: ${error.message || 'unknown error'}`);
    } finally {
      setLoading(false);
    }
  };

  const handleCancel = async () => {
    await clearDraft();
    onCancel?.();
  };

  // ========== DERIVED ==========
  const costPriceNum = parseFloat(formData.costPrice) || 0;
  const sellingPriceNum = parseFloat(formData.price) || 0;
  const profitAmount = sellingPriceNum - costPriceNum;
  const profitPercentage = costPriceNum > 0 ? (profitAmount / costPriceNum) * 100 : 0;

  const totalQuantity = variants.reduce((s, v) => s + (parseInt(v.quantity) || 0), 0);
  const totalKilimani = variants.reduce((s, v) => s + (parseInt(v.kilimaniStock) || 0), 0);
  const totalImenti = variants.reduce((s, v) => s + (parseInt(v.imentiStock) || 0), 0);

  const visibleVariantFields = () => {
    if (selectedStockLocation === 'warehouse') return ['quantity'];
    if (selectedStockLocation === 'kilimani') return ['kilimaniStock'];
    if (selectedStockLocation === 'imenti') return ['imentiStock'];
    return ['quantity', 'kilimaniStock', 'imentiStock'];
  };

  const stockLocations = [
    { value: 'warehouse', label: 'Warehouse' },
    { value: 'kilimani', label: 'Kilimani' },
    { value: 'imenti', label: 'Imenti' },
    { value: 'all', label: 'All Locations' },
  ];

  // ========== RENDER ==========
  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: '#fff' }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 16, paddingBottom: 120 }}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* Barcode Scan Button */}
        <View style={styles.scanCard}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
            <Feather name="maximize" size={18} color="#2563eb" />
            <View style={{ flex: 1 }}>
              <Text style={styles.scanTitle}>Barcode Reader</Text>
              <Text style={styles.scanHint}>Tap to scan or type manually below</Text>
            </View>
          </View>
          <TouchableOpacity
            onPress={() => {
              setScanModalOpen(true);
              setScanBuffer('');
            }}
            style={styles.scanBtn}
          >
            <Feather name="maximize" size={14} color="#fff" />
            <Text style={styles.scanBtnText}>Scan</Text>
          </TouchableOpacity>
        </View>

        {/* Product Code */}
        <Field
          label="Product Code (Barcode / SKU)"
          required
          extra={
            !initialData && formData.category
              ? 'Auto-generated (starts with TDW). You can override it.'
              : 'Unique identifier — scan or enter manually.'
          }
        >
          <View style={styles.inputWithIcon}>
            <Feather name="hash" size={14} color="#94a3b8" />
            <TextInput
              style={[styles.input, { flex: 1, borderWidth: 0, paddingVertical: 0 }]}
              value={formData.id}
              onChangeText={handleIdChange}
              placeholder={!initialData && formData.category ? 'Auto-generated' : 'e.g. 1234567890'}
              placeholderTextColor="#94a3b8"
              autoCapitalize="none"
            />
          </View>
        </Field>

        {/* Title */}
        <Field label="Title" required>
          <StyledInput
            value={formData.title}
            onChangeText={(v) => setFormData((p) => ({ ...p, title: v }))}
            placeholder="Product title"
          />
        </Field>

        {/* Brand */}
        <SelectField
          label="Brand"
          value={formData.brand}
          onSelect={(v) => setFormData((p) => ({ ...p, brand: v }))}
          options={BRANDS}
          placeholder="Select a brand"
          extra="Search by scrolling — full list loaded"
        />

        {/* Buying price */}
        <Field label="Buying Price (Cost)" required>
          <StyledInput
            value={formData.costPrice}
            onChangeText={(v) => setFormData((p) => ({ ...p, costPrice: v }))}
            keyboardType="numeric"
            placeholder="0"
          />
        </Field>

        {/* Selling price */}
        <Field
          label="Selling Price"
          required
          extra={
            sellingPriceNum < costPriceNum
              ? 'Selling price should be ≥ buying price'
              : null
          }
        >
          <StyledInput
            value={formData.price}
            onChangeText={(v) => setFormData((p) => ({ ...p, price: v }))}
            keyboardType="numeric"
            placeholder="0"
          />
        </Field>

        {/* Profit preview */}
        <View style={styles.profitPreview}>
          <Text style={styles.profitPreviewLabel}>Profit Preview</Text>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
            <Text
              style={[
                styles.profitAmount,
                { color: profitAmount >= 0 ? '#16a34a' : '#dc2626' },
              ]}
            >
              {profitAmount >= 0 ? '+' : '-'} KSh{' '}
              {Math.abs(profitAmount).toLocaleString()}
            </Text>
            <Text style={styles.profitPercent}>({profitPercentage.toFixed(2)}%)</Text>
          </View>
          {sellingPriceNum < costPriceNum && (
            <Text style={styles.profitWarning}>
              Selling price is less than buying price → negative profit
            </Text>
          )}
        </View>

        {/* Discount */}
        <Field label="Discount (%)">
          <StyledInput
            value={formData.discount}
            onChangeText={(v) => setFormData((p) => ({ ...p, discount: v }))}
            keyboardType="numeric"
            placeholder="0"
          />
        </Field>

        {/* Category */}
        <SelectField
          label="Category"
          value={formData.category}
          onSelect={handleCategoryChange}
          options={CATEGORIES}
          placeholder="Select a category"
          required
        />

        {/* Subcategory */}
        <SelectField
          label="Subcategory"
          value={formData.subcategory}
          onSelect={(v) => setFormData((p) => ({ ...p, subcategory: v }))}
          options={subcategoryOptions.length > 0 ? subcategoryOptions : ['None']}
          placeholder={formData.category ? 'Select a subcategory' : 'Choose category first'}
          disabled={!formData.category}
          extra="Optional — depends on category"
        />

        {/* Location */}
        <Field label="Location">
          <StyledInput
            value={formData.location}
            onChangeText={(v) => setFormData((p) => ({ ...p, location: v }))}
            placeholder="e.g. Shelf A-3"
          />
        </Field>

        {/* Description */}
        <Field label="Description">
          <StyledInput
            value={formData.description}
            onChangeText={(v) => setFormData((p) => ({ ...p, description: v }))}
            placeholder="Optional notes"
            multiline
            rows={4}
          />
        </Field>

        {/* ========== VARIANTS ========== */}
        <View style={styles.variantSection}>
          <View style={styles.variantHeader}>
            <Text style={styles.variantTitle}>Variants (Size / Color / Stock)</Text>
          </View>
          <View style={styles.variantControls}>
            <Text style={styles.variantControlLabel}>Focus Stock:</Text>
            <View style={{ flex: 1, minWidth: 120 }}>
              <SelectField
                label=""
                value={selectedStockLocation}
                onSelect={setSelectedStockLocation}
                options={stockLocations}
              />
            </View>
            <TouchableOpacity onPress={addVariant} style={styles.addVariantBtn}>
              <Feather name="plus" size={14} color="#2563eb" />
              <Text style={styles.addVariantBtnText}>Add</Text>
            </TouchableOpacity>
          </View>

          {variants.map((variant, idx) => (
            <View key={idx} style={styles.variantCard}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <Text style={styles.variantCardTitle}>Variant #{idx + 1}</Text>
                <TouchableOpacity onPress={() => removeVariant(idx)} style={styles.variantRemoveBtn}>
                  <Feather name="trash-2" size={14} color="#dc2626" />
                </TouchableOpacity>
              </View>

              <View style={{ flexDirection: 'row', gap: 8, marginBottom: 8 }}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.variantFieldLabel}>Size</Text>
                  <StyledInput
                    value={variant.size}
                    onChangeText={(v) => updateVariant(idx, 'size', v)}
                    placeholder="e.g. M, L, 38"
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.variantFieldLabel}>Color</Text>
                  <StyledInput
                    value={variant.color}
                    onChangeText={(v) => updateVariant(idx, 'color', v)}
                    placeholder="e.g. Red"
                  />
                </View>
              </View>

              <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                {visibleVariantFields().includes('quantity') && (
                  <View style={{ flex: 1, minWidth: 90 }}>
                    <Text style={styles.variantFieldLabel}>Warehouse</Text>
                    <StyledInput
                      value={String(variant.quantity || 0)}
                      onChangeText={(v) => updateVariant(idx, 'quantity', parseInt(v) || 0)}
                      keyboardType="numeric"
                    />
                  </View>
                )}
                {visibleVariantFields().includes('kilimaniStock') && (
                  <View style={{ flex: 1, minWidth: 90 }}>
                    <Text style={styles.variantFieldLabel}>Kilimani</Text>
                    <StyledInput
                      value={String(variant.kilimaniStock || 0)}
                      onChangeText={(v) => updateVariant(idx, 'kilimaniStock', parseInt(v) || 0)}
                      keyboardType="numeric"
                    />
                  </View>
                )}
                {visibleVariantFields().includes('imentiStock') && (
                  <View style={{ flex: 1, minWidth: 90 }}>
                    <Text style={styles.variantFieldLabel}>Imenti</Text>
                    <StyledInput
                      value={String(variant.imentiStock || 0)}
                      onChangeText={(v) => updateVariant(idx, 'imentiStock', parseInt(v) || 0)}
                      keyboardType="numeric"
                    />
                  </View>
                )}
              </View>
            </View>
          ))}

          {variants.length > 0 && (
            <View style={styles.variantTotals}>
              {selectedStockLocation === 'all' ? (
                <>
                  <Text style={styles.variantTotalsText}>
                    Warehouse: <Text style={{ fontWeight: '800' }}>{totalQuantity}</Text>
                  </Text>
                  <Text style={styles.variantTotalsText}>
                    Kilimani: <Text style={{ fontWeight: '800' }}>{totalKilimani}</Text>
                  </Text>
                  <Text style={styles.variantTotalsText}>
                    Imenti: <Text style={{ fontWeight: '800' }}>{totalImenti}</Text>
                  </Text>
                </>
              ) : (
                <Text style={styles.variantTotalsText}>
                  {selectedStockLocation.charAt(0).toUpperCase() + selectedStockLocation.slice(1)} total:{' '}
                  <Text style={{ fontWeight: '800' }}>
                    {selectedStockLocation === 'warehouse'
                      ? totalQuantity
                      : selectedStockLocation === 'kilimani'
                      ? totalKilimani
                      : totalImenti}
                  </Text>
                </Text>
              )}
            </View>
          )}
        </View>

        {/* ========== MAIN IMAGE ========== */}
        <Field label="Main Image" extra="Optional — only one image">
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <ImagePickerTile
              uri={mainImage?.uri || null}
              onPick={pickMainImage}
              onRemove={() => setMainImage(null)}
            />
          </View>
        </Field>

        {/* ========== SECONDARY IMAGES ========== */}
        <Field label="Secondary Images" extra={`Optional — ${secondaryImages.length} added`}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {secondaryImages.map((img, idx) => (
              <ImagePickerTile
                key={idx}
                uri={img.uri}
                onPick={pickSecondaryImages}
                onRemove={() =>
                  setSecondaryImages((prev) => prev.filter((_, i) => i !== idx))
                }
              />
            ))}
            <ImagePickerTile uri={null} onPick={pickSecondaryImages} />
          </View>
        </Field>

        {/* ========== VIDEO ========== */}
        <Field label="Video" extra="Optional">
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {videoFile ? (
              <View style={{ position: 'relative', width: 90, height: 90 }}>
                <View
                  style={{
                    width: '100%',
                    height: '100%',
                    borderRadius: 8,
                    backgroundColor: '#1e293b',
                    justifyContent: 'center',
                    alignItems: 'center',
                  }}
                >
                  <Feather name="video" size={28} color="#fff" />
                  <Text style={{ color: '#cbd5e1', fontSize: 9, marginTop: 4 }} numberOfLines={1}>
                    {videoFile.fileName || 'Video'}
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={() => setVideoFile(null)}
                  style={{
                    position: 'absolute',
                    top: 2,
                    right: 2,
                    width: 22,
                    height: 22,
                    borderRadius: 11,
                    backgroundColor: 'rgba(0,0,0,0.7)',
                    justifyContent: 'center',
                    alignItems: 'center',
                  }}
                >
                  <Feather name="x" size={12} color="#fff" />
                </TouchableOpacity>
              </View>
            ) : (
              <TouchableOpacity
                onPress={pickVideo}
                style={{
                  width: 90,
                  height: 90,
                  borderRadius: 8,
                  backgroundColor: '#f9fafb',
                  borderWidth: 1,
                  borderStyle: 'dashed',
                  borderColor: '#cbd5e1',
                  justifyContent: 'center',
                  alignItems: 'center',
                }}
              >
                <Feather name="video" size={20} color="#64748b" />
                <Text style={{ fontSize: 10, color: '#64748b', marginTop: 4 }}>Upload</Text>
              </TouchableOpacity>
            )}
          </View>
        </Field>
      </ScrollView>

      {/* ========== FOOTER ========== */}
      <View style={styles.footer}>
        <TouchableOpacity onPress={handleCancel} style={styles.cancelBtn} disabled={loading}>
          <Text style={styles.cancelBtnText}>Cancel</Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={handleSave}
          style={[styles.saveBtn, loading && { opacity: 0.7 }]}
          disabled={loading}
        >
          {loading ? (
            <ActivityIndicator size="small" color="#fff" />
          ) : (
            <Text style={styles.saveBtnText}>
              {initialData ? 'Update Product' : 'Create Product'}
            </Text>
          )}
        </TouchableOpacity>
      </View>

      {/* ========== SCAN MODAL ========== */}
      <Modal
        visible={scanModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => {
          setScanModalOpen(false);
          setScanBuffer('');
        }}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.modalOverlay}
        >
          <View style={styles.scanModalCard}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <Text style={styles.scanModalTitle}>Scan Barcode</Text>
              <TouchableOpacity
                onPress={() => {
                  setScanModalOpen(false);
                  setScanBuffer('');
                }}
              >
                <Feather name="x" size={20} color="#64748b" />
              </TouchableOpacity>
            </View>
            <Text style={styles.scanHint}>
              Use a Bluetooth/USB barcode scanner (HID mode) or type manually. The scanned code will be set as the Product Code.
            </Text>
            <TextInput
              style={[styles.input, { marginTop: 12, fontSize: 16, textAlign: 'center', letterSpacing: 2 }]}
              value={scanBuffer}
              onChangeText={setScanBuffer}
              placeholder="Waiting for scan…"
              placeholderTextColor="#94a3b8"
              autoFocus
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="done"
              onSubmitEditing={() => {
                if (scanBuffer.trim()) {
                  handleIdChange(scanBuffer.trim());
                  setIsAutoGenerated(false);
                  setScanModalOpen(false);
                  setScanBuffer('');
                }
              }}
            />
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
              <TouchableOpacity
                onPress={() => {
                  setScanModalOpen(false);
                  setScanBuffer('');
                }}
                style={styles.cancelBtn}
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  if (scanBuffer.trim()) {
                    handleIdChange(scanBuffer.trim());
                    setIsAutoGenerated(false);
                    setScanModalOpen(false);
                    setScanBuffer('');
                  }
                }}
                style={styles.saveBtn}
              >
                <Text style={styles.saveBtnText}>Apply</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </KeyboardAvoidingView>
  );
}

// ==================== STYLES ====================
const styles = StyleSheet.create({
  fieldLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#374151',
    marginBottom: 6,
  },
  fieldExtra: {
    fontSize: 10,
    color: '#6b7280',
    marginTop: 4,
  },
  input: {
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#d1d5db',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: '#0f172a',
    minHeight: 42,
  },
  inputWithIcon: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#d1d5db',
    borderRadius: 10,
    paddingHorizontal: 12,
    minHeight: 42,
  },
  selectRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  selectText: {
    fontSize: 14,
    fontWeight: '500',
    flex: 1,
    marginRight: 6,
  },

  // Scan card
  scanCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#eff6ff',
    borderRadius: 10,
    padding: 12,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#dbeafe',
  },
  scanTitle: { fontSize: 13, fontWeight: '700', color: '#1e40af' },
  scanHint: { fontSize: 10, color: '#64748b', marginTop: 2 },
  scanBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#2563eb',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  scanBtnText: { color: '#fff', fontSize: 12, fontWeight: '700' },

  // Profit preview
  profitPreview: {
    backgroundColor: '#f8fafc',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    padding: 12,
    marginBottom: 12,
  },
  profitPreviewLabel: { fontSize: 12, color: '#475569', fontWeight: '600' },
  profitAmount: { fontSize: 16, fontWeight: '800', marginTop: 4 },
  profitPercent: { fontSize: 13, color: '#64748b', fontWeight: '600' },
  profitWarning: { fontSize: 11, color: '#dc2626', marginTop: 6 },

  // Variant section
  variantSection: {
    backgroundColor: '#f8fafc',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    padding: 12,
    marginBottom: 12,
  },
  variantHeader: { marginBottom: 8 },
  variantTitle: { fontSize: 14, fontWeight: '800', color: '#0f172a' },
  variantControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
    flexWrap: 'wrap',
  },
  variantControlLabel: { fontSize: 12, color: '#475569', fontWeight: '600' },
  addVariantBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#dbeafe',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  addVariantBtnText: { fontSize: 12, color: '#2563eb', fontWeight: '700' },

  variantCard: {
    backgroundColor: '#fff',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    padding: 10,
    marginBottom: 8,
  },
  variantCardTitle: { fontSize: 12, fontWeight: '700', color: '#334155' },
  variantRemoveBtn: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: '#fee2e2',
    justifyContent: 'center',
    alignItems: 'center',
  },
  variantFieldLabel: {
    fontSize: 10,
    color: '#64748b',
    fontWeight: '600',
    marginBottom: 4,
    textTransform: 'uppercase',
  },
  variantTotals: {
    marginTop: 6,
    padding: 10,
    backgroundColor: '#fff',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    gap: 4,
  },
  variantTotalsText: { fontSize: 12, color: '#334155' },

  // Footer
  footer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    gap: 10,
    padding: 14,
    backgroundColor: '#fff',
    borderTopWidth: 1,
    borderTopColor: '#e2e8f0',
    elevation: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -2 },
    shadowOpacity: 0.05,
    shadowRadius: 6,
  },
  cancelBtn: {
    flex: 1,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#f1f5f9',
    borderRadius: 12,
  },
  cancelBtnText: { color: '#475569', fontSize: 14, fontWeight: '700' },
  saveBtn: {
    flex: 2,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#2563eb',
    borderRadius: 12,
  },
  saveBtnText: { color: '#fff', fontSize: 14, fontWeight: '700' },

  // Modals
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  pickerCard: {
    backgroundColor: '#fff',
    borderRadius: 14,
    padding: 8,
    width: '100%',
    maxWidth: 380,
  },
  pickerTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#334155',
    padding: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  pickerOption: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  pickerOptionActive: { backgroundColor: '#eff6ff' },
  pickerOptionText: { fontSize: 14, color: '#334155', flex: 1, marginRight: 8 },
  pickerOptionTextActive: { color: '#2563eb', fontWeight: '700' },

  scanModalCard: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 20,
    width: '100%',
    maxWidth: 380,
  },
  scanModalTitle: { fontSize: 17, fontWeight: '800', color: '#0f172a' },
});