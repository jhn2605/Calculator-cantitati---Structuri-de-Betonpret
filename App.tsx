
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { GoogleGenAI, GenerateContentResponse, Type } from "@google/genai";
import { SantierPanel } from './santier/SantierPanel';

// =================================================================================
// 0. AI INITIALIZATION
// =================================================================================
// IMPORTANT: The API key is sourced from environment variables.
// Ensure `process.env.API_KEY` is configured in your deployment environment.
let ai: GoogleGenAI | null = null;
try {
    ai = new GoogleGenAI({ apiKey: process.env.API_KEY as string });
} catch (error) {
    console.error("Failed to initialize GoogleGenAI. API_KEY might be missing.", error);
}


// =================================================================================
// 1. TYPE DEFINITIONS
// =================================================================================

type Category = 'infrastructura' | 'suprastructura' | 'acoperis';

interface Dimensions {
    [key: string]: number;
}

interface StructuralElement {
    id: number;
    category: Category;
    categoryText: string;
    type: string;
    typeText: string;
    dimensions: Dimensions;
    quantity: number;
    concreteClass?: string;
}

interface ElementTypeConfig {
    value: string;
    text: string;
    fields: string[];
}

interface ElementTypes {
    infrastructura: ElementTypeConfig[];
    suprastructura: ElementTypeConfig[];
    acoperis: ElementTypeConfig[];
}

interface FieldLabels {
    [key: string]: string;
}

interface GroundingChunk {
    web: {
        uri: string;
        title: string;
    };
}

interface PriceData {
    [key: string]: number | undefined;
    concreteC8_10?: number;
    concreteC12_15?: number;
    concreteC16_20?: number;
    concreteC20_25?: number;
    concreteC25_30?: number;
    concreteC30_37?: number;
    steel?: number;
    formwork?: number;
    wood?: number;
    roofing?: number;
}


// =================================================================================
// 2. CONSTANTS
// =================================================================================

const ELEMENT_TYPES: ElementTypes = {
    infrastructura: [
        { value: 'grindaSimpla', text: 'Grindă simplă', fields: ['lungime','latime','inaltime'] },
        { value: 'betonEgalizare', text: 'Beton de egalizare', fields: ['lungime','latime','inaltime'] },
        { value: 'grindaT', text: 'Grindă T', fields: ['lungime','latimeTalpa','latimeElevati','inaltimeTalpa','inaltimeElevati'] },
        { value: 'fundatieIzolata',text: 'Fundaţie izolată', fields: ['Lbloc','lbloc','hbloc','Lcuzinet','lcuzinet','hcuzinet'] },
        { value: 'placaCota0', text: 'Placa cota 0', fields: ['suprafata', 'grosime', 'perimetru'] }
    ],
    suprastructura: [
        { value: 'stalpRectangular', text: 'Stâlp Rectangular', fields: ['lungime', 'latime', 'inaltime'] },
        { value: 'stalpCircular', text: 'Stâlp Circular', fields: ['diametru', 'inaltime'] },
        { value: 'grindaSuprastructura', text: 'Grindă', fields: ['lungime', 'latime', 'inaltimeSubPlaca'] },
        { value: 'placa', text: 'Placă', fields: ['suprafata', 'grosime', 'perimetru'] }
    ],
    acoperis: [
        { value: 'sarpantaClasica', text: 'Șarpantă clasică', fields: ['lungimeCladire', 'latimeCladire', 'panta'] }
    ]
};

const FIELD_LABELS: FieldLabels = {
    lungime: 'Lungime (m)', latime: 'Lăţime (m)', inaltime: 'Înălţime (m)',
    latimeTalpa: 'Lăţime talpă (m)', inaltimeTalpa: 'Înălţime talpă (m)',
    latimeElevati: 'Lăţime elevați (m)', inaltimeElevati: 'Înălţime elevație (m)',
    Lbloc: 'L bloc (m)', lbloc: 'l bloc (m)', hbloc: 'h bloc (m)',
    Lcuzinet: 'L cuzinet (m)', lcuzinet: 'l cuzinet (m)', hcuzinet: 'h cuzinet (m)',
    diametru: 'Diametru (m)', inaltimeSubPlaca: 'Înălțime sub placă (m)',
    suprafata: 'Suprafață (m²)', grosime: 'Grosime (h) (m)',
    perimetru: 'Perimetru (m)',
    lungimeCladire: 'Lungime clădire (m)', latimeCladire: 'Lățime clădire (m)', panta: 'Panta (°)'
};

const CONCRETE_CLASSES = ['C8/10', 'C12/15', 'C16/20', 'C20/25', 'C25/30', 'C30/37'];

// =================================================================================
// 3. UTILITY & SERVICE FUNCTIONS
// =================================================================================

// --- Calculation Service ---
const calculateVolume = (type: string, v: Dimensions): number => {
    switch(type) {
        case 'grindaT': return v.lungime * (v.latimeTalpa * v.inaltimeTalpa + v.latimeElevati * v.inaltimeElevati);
        case 'fundatieIzolata': return v.Lbloc * v.lbloc * v.hbloc + v.Lcuzinet * v.lcuzinet * v.hcuzinet;
        case 'stalpCircular': return Math.PI * Math.pow(v.diametru / 2, 2) * v.inaltime;
        case 'grindaSuprastructura': return v.lungime * v.latime * v.inaltimeSubPlaca;
        case 'placa': case 'placaCota0': return v.suprafata * v.grosime;
        case 'grindaSimpla': case 'betonEgalizare': case 'stalpRectangular': return v.lungime * v.latime * v.inaltime;
        default: return 0;
    }
};

const calculateFormwork = (type: string, v: Dimensions): number => {
    switch(type) {
        case 'grindaT': return (2*(v.latimeTalpa+v.inaltimeTalpa) + 2*(v.latimeElevati+v.inaltimeElevati)) * v.lungime;
        case 'fundatieIzolata': return 2*(v.Lbloc+v.lbloc)*v.hbloc + 2*(v.Lcuzinet+v.lcuzinet)*v.hcuzinet;
        case 'stalpCircular': return Math.PI * v.diametru * v.inaltime;
        case 'grindaSuprastructura': return (2 * v.inaltimeSubPlaca + v.latime) * v.lungime;
        case 'placa': case 'placaCota0': return v.suprafata + v.perimetru * v.grosime;
        case 'grindaSimpla': case 'betonEgalizare': case 'stalpRectangular': return 2 * (v.lungime + v.latime) * v.inaltime;
        default: return 0;
    }
};

const calculateReinforcement = (volume: number, type: string): number => {
    if (type === 'betonEgalizare') return 0; // Betonul de egalizare nu are armatura
    return volume * 120; // kg
};

const calculateCrossSectionalArea = (type: string, v: Dimensions): number => {
    switch(type) {
        case 'grindaSimpla': case 'stalpRectangular': return v.latime * v.inaltime;
        case 'grindaSuprastructura': return v.latime * v.inaltimeSubPlaca;
        case 'stalpCircular': return Math.PI * Math.pow(v.diametru / 2, 2);
        case 'grindaT': return v.latimeTalpa * v.inaltimeTalpa + v.latimeElevati * v.inaltimeElevati;
        case 'fundatieIzolata': return v.Lcuzinet * v.lcuzinet; // Armatura cuzinetului
        case 'placa': case 'placaCota0': return 1 * v.grosime; // Arie pentru o fâșie de 1m lățime
        default: return 0;
    }
};

const calculateMinReinforcementArea = (type: string, v: Dimensions): number => {
    if (type === 'betonEgalizare') return 0;
    const areaM2 = calculateCrossSectionalArea(type, v);
    if (areaM2 === 0) return 0;
    // As,min = 0.002 * Ac. Conversie din m² în cm² (1 m² = 10000 cm²)
    return areaM2 * 0.002 * 10000;
};


const calculateRoofArea = (type: string, v: Dimensions): number => {
    if (type === 'sarpantaClasica') {
        const pantaRad = v.panta * (Math.PI / 180);
        const lungimeAstreala = (v.latimeCladire / 2) / Math.cos(pantaRad);
        return lungimeAstreala * v.lungimeCladire * 2;
    }
    return 0;
}

const calculateWoodVolume = (type: string, v: Dimensions): number => {
    if (type === 'sarpantaClasica') {
        // More accurate estimation based on actual roof area. Assumes a factor of 0.05 m³ of timber per m² of roof surface.
        return calculateRoofArea(type, v) * 0.05;
    }
    return 0;
}


// --- Drawing Service ---
const drawSection = (ctx: CanvasRenderingContext2D, type: string, v: Dimensions) => {
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.strokeStyle = '#334155'; ctx.lineWidth = 1.5; ctx.font = '12px Inter'; ctx.fillStyle = '#334155';
    const w = ctx.canvas.width, h = ctx.canvas.height, margin = 40, offset = 30;

    const drawRectAndLabels = (lat: number, alt: number, color: string, labelX: string, labelY: string) => {
        const scale = Math.min((w - 2 * margin) / lat, (h - 2 * margin) / alt);
        const rectW = lat * scale, rectH = alt * scale;
        const x = (w - rectW) / 2, y = (h - rectH) / 2;
        ctx.fillStyle = color;
        ctx.fillRect(x,y,rectW,rectH);
        ctx.strokeRect(x,y,rectW,rectH);
        ctx.textAlign = 'center';
        ctx.fillText(labelX, x + rectW/2, y + rectH + 20);
        ctx.save();
        ctx.translate(x - offset, y + rectH / 2);
        ctx.rotate(-Math.PI / 2);
        ctx.textAlign = 'center';
        ctx.fillText(labelY, 0, 0);
        ctx.restore();
    };

    switch(type) {
        case 'fundatieIzolata': { 
            const maxLat = Math.max(v.lbloc, v.lcuzinet), totH = v.hbloc + v.hcuzinet, scale = Math.min((w - 2 * margin) / maxLat, (h - 2 * margin) / totH);
            const bL = v.lbloc * scale, bH = v.hbloc * scale, cL = v.lcuzinet * scale, cH = v.hcuzinet * scale, totalH = bH + cH;
            const xB = (w - bL) / 2, yB = (h - totalH) / 2 + cH, xC = xB + (bL - cL) / 2, yC = yB - cH;
            ctx.fillStyle = '#a7f3d0'; ctx.fillRect(xB, yB, bL, bH); ctx.strokeRect(xB, yB, bL, bH);
            ctx.fillStyle = '#bae6fd'; ctx.fillRect(xC, yC, cL, cH); ctx.strokeRect(xC, yC, cL, cH);
            ctx.fillStyle = '#334155'; ctx.textAlign = 'center';
            ctx.fillText(`${v.lbloc.toFixed(2)} m`, xB + bL / 2, yB + bH + 20);
            ctx.fillText(`${v.lcuzinet.toFixed(2)} m`, xC + cL / 2, yC - 10);
            ctx.save(); ctx.translate(xB - offset, yB + bH / 2); ctx.rotate(-Math.PI / 2); ctx.textAlign = 'center'; ctx.fillText(`${v.hbloc.toFixed(2)} m`, 0, 0); ctx.restore();
            ctx.save(); ctx.translate(xC - offset, yC + cH / 2); ctx.rotate(-Math.PI / 2); ctx.textAlign = 'center'; ctx.fillText(`${v.hcuzinet.toFixed(2)} m`, 0, 0); ctx.restore();
            break;
        }
        case 'grindaT': {
            const maxLat = Math.max(v.latimeTalpa, v.latimeElevati), totH = v.inaltimeTalpa + v.inaltimeElevati, scale = Math.min((w - 2 * margin) / maxLat, (h - 2 * margin) / totH);
            const tL = v.latimeTalpa * scale, tH = v.inaltimeTalpa * scale, eL = v.latimeElevati * scale, eH = v.inaltimeElevati * scale, totalH = tH + eH;
            const yT = (h-totalH)/2, xT = (w-tL)/2, yE = yT+tH, xE = (w-eL)/2;
            ctx.fillStyle = '#bae6fd'; ctx.fillRect(xT, yT, tL, tH); ctx.strokeRect(xT, yT, tL, tH);
            ctx.fillStyle = '#a7f3d0'; ctx.fillRect(xE, yE, eL, eH); ctx.strokeRect(xE, yE, eL, eH);
            ctx.fillStyle = '#334155'; ctx.textAlign = 'center';
            ctx.fillText(`${v.latimeTalpa.toFixed(2)} m`, xT + tL/2, yT - 10);
            ctx.save(); ctx.translate(xT-offset, yT+tH/2); ctx.rotate(-Math.PI/2); ctx.textAlign='center'; ctx.fillText(`${v.inaltimeTalpa.toFixed(2)} m`, 0,0); ctx.restore();
            ctx.save(); ctx.translate(xE-offset, yE+eH/2); ctx.rotate(-Math.PI/2); ctx.textAlign='center'; ctx.fillText(`${v.inaltimeElevati.toFixed(2)} m`, 0,0); ctx.restore();
            break;
        }
        case 'stalpRectangular': {
            drawRectAndLabels(v.latime, v.lungime, '#bae6fd', `${v.latime.toFixed(2)} m`, `${v.lungime.toFixed(2)} m`);
            break;
        }
        case 'stalpCircular': {
            const scale = (Math.min(w, h) - 2 * margin) / v.diametru, radius = (v.diametru * scale) / 2;
            const x = w / 2, y = h / 2;
            ctx.fillStyle = '#bae6fd';
            ctx.beginPath(); ctx.arc(x, y, radius, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
            ctx.textAlign = 'center';
            ctx.fillText(`Ø ${v.diametru.toFixed(2)} m`, x, y + radius + 20);
            break;
        }
        case 'placa': case 'placaCota0': {
            drawRectAndLabels(2.0, v.grosime, '#fed7aa', 'Secțiune Placă (1m lățime)', `h = ${v.grosime.toFixed(2)} m`);
            break;
        }
        case 'sarpantaClasica': {
            const pantaRad = v.panta * (Math.PI / 180);
            const base = w - 2 * margin;
            const height = (base / 2) * Math.tan(pantaRad);
            const scale = Math.min(1, (h - 2 * margin) / height);
            
            const scaledBase = base * scale;
            const scaledHeight = height * scale;

            const x = (w - scaledBase) / 2;
            const y = (h - scaledHeight) / 2;

            ctx.fillStyle = '#fde68a'; // Wood color
            ctx.beginPath();
            ctx.moveTo(x, y + scaledHeight);
            ctx.lineTo(x + scaledBase, y + scaledHeight);
            ctx.lineTo(x + scaledBase / 2, y);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();

            ctx.fillStyle = '#334155';
            ctx.textAlign = 'center';
            ctx.fillText(`${v.latimeCladire.toFixed(2)} m`, w / 2, y + scaledHeight + 20);
            ctx.fillText(`${v.panta.toFixed(2)}°`, w / 2, y + scaledHeight / 2);
            break;
        }
        default: { // grindaSimpla, betonEgalizare, grindaSuprastructura
            const lat = v.latime;
            const alt = (type === 'grindaSuprastructura') ? v.inaltimeSubPlaca : v.inaltime;
            const color = type === 'betonEgalizare' ? '#fed7aa' : '#bae6fd';
            drawRectAndLabels(lat, alt, color, `${lat.toFixed(2)} m`, `${alt.toFixed(2)} m`);
        }
    }
};

// =================================================================================
// 4. UI-ONLY COMPONENTS
// =================================================================================

const Card: React.FC<{children: React.ReactNode; className?: string}> = ({ children, className = '' }) => (
  <div className={`bg-white shadow-lg rounded-xl p-6 border border-slate-200 ${className}`}>
    {children}
  </div>
);

const CardTitle: React.FC<{children: React.ReactNode; subtitle?: string}> = ({ children, subtitle }) => (
    <div className="mb-6">
        <h2 className="text-xl font-bold text-slate-800">{children}</h2>
        {subtitle && <p className="text-sm text-slate-500 mt-1">{subtitle}</p>}
    </div>
);

const Button: React.FC<{children: React.ReactNode; onClick: (e?: React.MouseEvent<HTMLButtonElement>) => void; disabled?: boolean; variant?: 'primary' | 'danger' | 'secondary' | 'special' | 'ghost'; className?: string}> = ({ children, onClick, disabled = false, variant = 'primary', className = '' }) => {
    const colors = {
        primary: 'bg-blue-600 hover:bg-blue-700 text-white',
        danger: 'bg-red-600 hover:bg-red-700 text-white',
        secondary: 'bg-slate-200 hover:bg-slate-300 text-slate-800',
        special: 'bg-gradient-to-r from-purple-500 to-indigo-600 hover:from-purple-600 hover:to-indigo-700 text-white',
        ghost: 'bg-transparent hover:bg-slate-100 text-slate-600'
    };
    return (
        <button
            onClick={onClick}
            disabled={disabled}
            className={`px-4 py-2 rounded-lg font-semibold transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-offset-2 flex items-center justify-center gap-2 ${colors[variant]} ${disabled ? 'opacity-50 cursor-not-allowed' : ''} ${className}`}
        >
            {children}
        </button>
    );
};

const Input: React.FC<React.InputHTMLAttributes<HTMLInputElement> & {label: string}> = ({ label, id, ...props }) => (
    <div>
        <label htmlFor={id} className="block text-sm font-medium text-slate-600 mb-1">{label}</label>
        <input id={id} {...props} className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-blue-500 focus:border-blue-500 transition"/>
    </div>
);

const Select: React.FC<React.SelectHTMLAttributes<HTMLSelectElement> & {label: string}> = ({ label, id, children, ...props }) => (
    <div>
        <label htmlFor={id} className="block text-sm font-medium text-slate-600 mb-1">{label}</label>
        <select id={id} {...props} className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-blue-500 focus:border-blue-500 transition bg-white">
            {children}
        </select>
    </div>
);

const IconPencil: React.FC<{className?: string}> = ({className}) => ( <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/></svg> );
const IconTrash: React.FC<{className?: string}> = ({className}) => ( <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg> );
const IconSparkles: React.FC<{className?: string}> = ({className}) => ( <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}><path d="m12 3-1.9 5.8-5.8 1.9 5.8 1.9L12 18l1.9-5.8 5.8-1.9-5.8-1.9L12 3z"/><path d="M5 3v4"/><path d="M19 17v4"/><path d="M3 5h4"/><path d="M17 19h4"/></svg> );
const IconShieldCheck: React.FC<{className?: string}> = ({className}) => ( <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg> );
const IconCalculator: React.FC<{className?: string}> = ({className}) => ( <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}><rect x="4" y="2" width="16" height="20" rx="2" /><line x1="8" y1="6" x2="16" y2="6" /><line x1="16" y1="14" x2="8" y2="14" /><line x1="16" y1="18" x2="8" y2="18" /><line x1="10" y1="10" x2="14" y2="10" /></svg> );
const Spinner: React.FC<{isText?: boolean}> = ({ isText = false }) => ( <svg className={`animate-spin h-5 w-5 ${isText ? 'text-blue-600' : 'text-white'}`} xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg> );

// =================================================================================
// 5. FEATURE COMPONENTS
// =================================================================================

interface ElementFormProps {
    onAddElement: (element: Omit<StructuralElement, 'id'>) => void;
}
const ElementForm = React.memo<ElementFormProps>(({ onAddElement }) => {
    const [category, setCategory] = useState<Category | ''>('');
    const [type, setType] = useState('');
    const [dimensions, setDimensions] = useState<Dimensions>({});
    const [quantity, setQuantity] = useState(1);
    const [concreteClass, setConcreteClass] = useState(CONCRETE_CLASSES[2]);
    const [key, setKey] = useState(0);

    const availableTypes = category ? ELEMENT_TYPES[category] : [];
    const selectedTypeConfig = availableTypes.find(t => t.value === type);
    const isConcrete = category === 'infrastructura' || category === 'suprastructura';

    const handleCategoryChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
        setCategory(e.target.value as Category);
        setType('');
        setDimensions({});
    };

    const handleTypeChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
        setType(e.target.value);
        setDimensions({});
    };

    const handleDimensionChange = (field: string, value: string) => {
        setDimensions(prev => ({ ...prev, [field]: parseFloat(value) }));
    };

    const handleSubmit = () => {
        if (!category || !type || !selectedTypeConfig) {
            alert('Vă rugăm selectați toate opțiunile.'); return;
        }
        for (const field of selectedTypeConfig.fields) {
            if (isNaN(dimensions[field]) || dimensions[field] <= 0) {
                alert(`Valoarea pentru ${FIELD_LABELS[field]} trebuie să fie pozitivă.`); return;
            }
        }
        if (isNaN(quantity) || quantity < 1) {
            alert('Numărul de bucăți trebuie să fie un număr pozitiv.'); return;
        }
        
        onAddElement({
            category,
            categoryText: category.charAt(0).toUpperCase() + category.slice(1),
            type,
            typeText: selectedTypeConfig.text,
            dimensions,
            quantity,
            ...(isConcrete && { concreteClass })
        });
        
        setDimensions({});
        setQuantity(1);
        setKey(prev => prev + 1);
    };

    return (
        <Card>
            <CardTitle subtitle="Selectați tipul de element și introduceți dimensiunile.">1. Adăugare Element</CardTitle>
            <div className="space-y-4" key={key}>
                <Select label="Alege categoria" value={category} onChange={handleCategoryChange}>
                    <option value="">-- Alege --</option>
                    <option value="infrastructura">Infrastructură</option>
                    <option value="suprastructura">Suprastructură</option>
                    <option value="acoperis">Acoperiș</option>
                </Select>
                {category && (
                    <Select label="Alege tipul de element" value={type} onChange={handleTypeChange}>
                        <option value="">-- Alege tipul --</option>
                        {availableTypes.map(t => <option key={t.value} value={t.value}>{t.text}</option>)}
                    </Select>
                )}
                {selectedTypeConfig && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t border-slate-200">
                        {selectedTypeConfig.fields.map(field => (
                            <Input key={field} id={field} label={FIELD_LABELS[field] || field} type="number" step="0.01" min="0.01" value={dimensions[field] || ''} onChange={(e) => handleDimensionChange(field, e.target.value)} />
                        ))}
                         {isConcrete && (
                            <Select label="Clasa beton" value={concreteClass} onChange={e => setConcreteClass(e.target.value)}>
                                {CONCRETE_CLASSES.map(c => <option key={c} value={c}>{c}</option>)}
                            </Select>
                         )}
                         <Input id="numarBucati" label="Număr bucăți" type="number" min="1" step="1" value={quantity} onChange={(e) => setQuantity(parseInt(e.target.value, 10))} />
                    </div>
                )}
                 {selectedTypeConfig && (
                    <div className="pt-4">
                        <Button onClick={handleSubmit} disabled={!type}> Calculează și Adaugă </Button>
                    </div>
                 )}
            </div>
        </Card>
    );
});

interface SectionCanvasProps { element?: StructuralElement; }
const SectionCanvas = React.memo<SectionCanvasProps>(({ element }) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
        const canvas = canvasRef.current; if (!canvas) return;
        const ctx = canvas.getContext('2d'); if (!ctx) return;
        if(element) {
            drawSection(ctx, element.type, element.dimensions);
        } else {
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            ctx.textAlign = 'center'; ctx.fillStyle = '#94a3b8'; ctx.font = '14px Inter';
            ctx.fillText('Selectați un element din tabel pentru a vedea secțiunea.', canvas.width / 2, canvas.height / 2);
        }
    }, [element]);
    
    return (
        <Card>
            <CardTitle subtitle="Vizualizarea secțiunii transversale a elementului selectat.">2. Secțiune Element</CardTitle>
            <div className="bg-slate-100 rounded-lg p-2">
              <canvas ref={canvasRef} width="500" height="250" className="w-full h-auto aspect-[2/1]"></canvas>
            </div>
        </Card>
    );
});


interface AIResultModalProps {
    result: { text: string; sources: GroundingChunk[] };
    onClose: () => void;
}
const AIResultModal: React.FC<AIResultModalProps> = ({ result, onClose }) => (
    <div className="fixed inset-0 bg-black bg-opacity-60 flex justify-center items-center z-50 p-4" onClick={onClose}>
        <div className="bg-white rounded-lg shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="p-6 border-b">
                <h3 className="text-xl font-bold text-slate-800">Rezultat Verificare AI</h3>
            </div>
            <div className="p-6 overflow-y-auto space-y-6">
                 <div className="prose prose-sm max-w-none text-slate-700">
                    <div dangerouslySetInnerHTML={{ __html: result.text.replace(/\n/g, '<br />') }} />
                </div>
                 {result.sources.length > 0 && (
                    <div className="p-4 bg-indigo-50 rounded-lg">
                        <h4 className="font-bold text-slate-800 mb-2">Surse Consultate</h4>
                        <ul className="list-disc list-inside space-y-1">
                            {result.sources.map((source, index) => (
                                <li key={index} className="text-sm truncate">
                                    <a href={source.web.uri} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline" title={source.web.title || source.web.uri}>
                                        {source.web.title || source.web.uri}
                                    </a>
                                </li>
                            ))}
                        </ul>
                    </div>
                )}
            </div>
            <div className="p-4 bg-slate-50 border-t flex justify-end">
                <Button onClick={onClose} variant="secondary">Închide</Button>
            </div>
        </div>
    </div>
);


interface ElementsTableProps {
    elements: StructuralElement[];
    selectedElementId: number | null;
    onSelectElement: (id: number) => void;
    onUpdateQuantity: (id: number, newQuantity: number) => void;
    onDeleteElements: (ids: number[]) => void;
}
const ElementsTable = React.memo<ElementsTableProps>(({ elements, selectedElementId, onSelectElement, onUpdateQuantity, onDeleteElements }) => {
    const [checkedIds, setCheckedIds] = useState<Set<number>>(new Set());
    const [editingElement, setEditingElement] = useState<StructuralElement | null>(null);
    const [complianceChecks, setComplianceChecks] = useState<{ [key: number]: { loading: boolean; error: string; result: { text: string; sources: GroundingChunk[] } | null } }>({});
    const [viewingCheckResult, setViewingCheckResult] = useState<{ text: string; sources: GroundingChunk[] } | null>(null);

    const handleSelectAll = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.checked) { setCheckedIds(new Set(elements.map(el => el.id))); } else { setCheckedIds(new Set()); }
    };
    
    const handleCheckChange = (id: number, isChecked: boolean) => {
        const newCheckedIds = new Set(checkedIds);
        if (isChecked) { newCheckedIds.add(id); } else { newCheckedIds.delete(id); }
        setCheckedIds(newCheckedIds);
    };

    const handleDeleteSelected = () => {
        if (window.confirm(`Sunteți sigur că doriți să ștergeți ${checkedIds.size} element(e)?`)) {
            onDeleteElements(Array.from(checkedIds));
            setCheckedIds(new Set());
        }
    };
    
    const handleVerifyCompliance = async (element: StructuralElement, minReinforcementArea: number) => {
        if (!ai) { 
             setComplianceChecks(prev => ({...prev, [element.id]: { loading: false, error: "AI client missing", result: null }}));
             return;
        }
        setComplianceChecks(prev => ({...prev, [element.id]: { loading: true, error: '', result: null }}));

        const prompt = `Pentru un element structural de tip "${element.typeText}" cu următoarele dimensiuni:
${Object.entries(element.dimensions).map(([key, val]) => `- ${FIELD_LABELS[key] || key}: ${val.toFixed(2)}m`).join('\n')}
Și clasa betonului: ${element.concreteClass || 'N/A'}

Am calculat o arie minimă de armătură longitudinală de ${minReinforcementArea.toFixed(2)} cm² (folosind formula simplificată A_s,min = 0.002 * A_c).

Te rog să verifici, folosind normativele din România (Eurocod 2, SR EN 1992-1-1 și anexa națională), dacă această valoare calculată este o abordare corectă și suficientă pentru acest tip specific de element. Explică dacă există alte formule sau cerințe (ex: procente diferite pentru grinzi vs stâlpi, condiții specifice) și care ar fi valoarea corectă sau un interval de valori conform normativului.

Prezintă un rezumat clar și structurat. Listează și URL-urile surselor consultate.`;
        
        try {
            const response: GenerateContentResponse = await ai.models.generateContent({
               model: "gemini-2.5-flash",
               contents: prompt,
               config: { tools: [{googleSearch: {}}] },
            });
            const sources = response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
            setComplianceChecks(prev => ({...prev, [element.id]: { loading: false, error: '', result: { text: response.text, sources: sources as GroundingChunk[] } }}));
        } catch(e) {
            console.error(e);
            const errorMsg = 'Eroare la interogarea AI.';
            setComplianceChecks(prev => ({...prev, [element.id]: { loading: false, error: errorMsg, result: null }}));
        }
    };

    return (
        <Card>
            <div className="flex justify-between items-center mb-6">
                <div>
                    <h2 className="text-xl font-bold text-slate-800">3. Listă Elemente Adăugate</h2>
                    <p className="text-sm text-slate-500 mt-1">Click pe rând pentru vizualizare. Folosiți bifele pentru ștergere multiplă.</p>
                </div>
                {checkedIds.size > 0 && ( <Button onClick={handleDeleteSelected} variant="danger"> Șterge Selecția ({checkedIds.size}) </Button> )}
            </div>
            <div className="overflow-x-auto">
                <table className="w-full text-sm text-left text-slate-500">
                    <thead className="text-xs text-slate-700 uppercase bg-slate-100">
                        <tr>
                            <th scope="col" className="p-4"><input type="checkbox" onChange={handleSelectAll} checked={elements.length > 0 && checkedIds.size === elements.length} /></th>
                            <th scope="col" className="px-6 py-3">Tip & Detalii</th>
                            <th scope="col" className="px-6 py-3">Dimensiuni</th>
                            <th scope="col" className="px-6 py-3 text-center">Nr. Buc</th>
                            <th scope="col" className="px-6 py-3 text-right">Vol. Beton (m³)</th>
                            <th scope="col" className="px-6 py-3 text-right">Cofraje (m²)</th>
                            <th scope="col" className="px-6 py-3 text-right">Armatură (kg)</th>
                            <th scope="col" className="px-6 py-3 text-center">A_s,min / Verificare</th>
                            <th scope="col" className="px-6 py-3 text-right">Vol. Lemn (m³)</th>
                            <th scope="col" className="px-6 py-3 text-right">Sup. Acoperiș (m²)</th>
                            <th scope="col" className="px-6 py-3 text-center">Acțiuni</th>
                        </tr>
                    </thead>
                    <tbody>
                        {elements.map(el => {
                            const isConcrete = el.category === 'infrastructura' || el.category === 'suprastructura';
                            let volumTotal = 0, cofrajeTotale = 0, armaturaTotala = 0, woodVolume = 0, roofArea = 0, minReinforcementArea = 0;

                            if (isConcrete) {
                                const volumUnitar = calculateVolume(el.type, el.dimensions);
                                const cofrajeUnitare = calculateFormwork(el.type, el.dimensions);
                                volumTotal = volumUnitar * el.quantity;
                                cofrajeTotale = cofrajeUnitare * el.quantity;
                                armaturaTotala = calculateReinforcement(volumTotal, el.type);
                                minReinforcementArea = calculateMinReinforcementArea(el.type, el.dimensions);
                            } else if (el.category === 'acoperis') {
                                woodVolume = calculateWoodVolume(el.type, el.dimensions) * el.quantity;
                                roofArea = calculateRoofArea(el.type, el.dimensions) * el.quantity;
                            }
                            
                            const check = complianceChecks[el.id];

                            return (
                                <tr key={el.id} className={`border-b hover:bg-slate-50 cursor-pointer ${selectedElementId === el.id ? 'bg-blue-50' : 'bg-white'}`} onClick={() => onSelectElement(el.id)} >
                                    <td className="w-4 p-4" onClick={e => e.stopPropagation()}><input type="checkbox" checked={checkedIds.has(el.id)} onChange={e => handleCheckChange(el.id, e.target.checked)} /></td>
                                    <td className="px-6 py-4 font-medium text-slate-900 whitespace-nowrap">
                                        {el.typeText}
                                        {el.concreteClass && <div className="text-xs text-slate-500">{el.concreteClass}</div>}
                                    </td>
                                    <td className="px-6 py-4 whitespace-pre text-xs">{Object.entries(el.dimensions).map(([key, val]) => `${FIELD_LABELS[key] || key}: ${(val as number).toFixed(2)}`).join('\n')}</td>
                                    <td className="px-6 py-4 text-center font-bold">{el.quantity}</td>
                                    <td className="px-6 py-4 text-right font-mono">{volumTotal > 0 ? volumTotal.toFixed(2) : '-'}</td>
                                    <td className="px-6 py-4 text-right font-mono">{cofrajeTotale > 0 ? cofrajeTotale.toFixed(2) : '-'}</td>
                                    <td className="px-6 py-4 text-right font-mono">{armaturaTotala > 0 ? armaturaTotala.toFixed(2) : '-'}</td>
                                    <td className="px-6 py-4 text-center" onClick={e => e.stopPropagation()}>
                                        {isConcrete && minReinforcementArea > 0 ? (
                                            <div className="flex flex-col items-center gap-2">
                                                <span className="font-mono text-xs whitespace-nowrap">
                                                    {minReinforcementArea.toFixed(2)} cm²
                                                    {(el.type === 'placa' || el.type === 'placaCota0') && ' / ml'}
                                                </span>
                                                {check?.result ? (
                                                     <button onClick={() => setViewingCheckResult(check.result)} className="text-xs text-green-600 font-semibold hover:underline">Vezi Rezultat</button>
                                                ) : check?.loading ? (
                                                    <div className="flex items-center justify-center text-xs text-slate-500"><Spinner isText={true} /><span className="ml-2">Verifică...</span></div>
                                                ) : (
                                                     <button onClick={() => handleVerifyCompliance(el, minReinforcementArea)} className="text-xs text-blue-600 font-semibold hover:underline" title="Verifică conformitatea cu normativele AI">Verifică</button>
                                                )}
                                                {check?.error && <span className="text-xs text-red-500">{check.error}</span>}
                                            </div>
                                        ) : '-'}
                                    </td>
                                    <td className="px-6 py-4 text-right font-mono">{woodVolume > 0 ? woodVolume.toFixed(3) : '-'}</td>
                                    <td className="px-6 py-4 text-right font-mono">{roofArea > 0 ? roofArea.toFixed(2) : '-'}</td>
                                    <td className="px-6 py-4 text-center" onClick={e => e.stopPropagation()}>
                                        <div className="flex items-center justify-center space-x-2">
                                            <button onClick={() => setEditingElement(el)} className="p-1 text-slate-500 hover:text-blue-600" title="Modifică cantitatea"><IconPencil/></button>
                                            <button onClick={() => { if(window.confirm('Ștergeți acest element?')) onDeleteElements([el.id])}} className="p-1 text-slate-500 hover:text-red-600" title="Șterge elementul"><IconTrash/></button>
                                        </div>
                                    </td>
                                </tr>
                            );
                        })}
                        {elements.length === 0 && ( <tr><td colSpan={11} className="text-center py-8 text-slate-500">Niciun element adăugat.</td></tr> )}
                    </tbody>
                </table>
            </div>
            {editingElement && ( <QuantityEditModal element={editingElement} onClose={() => setEditingElement(null)} onSave={(newQuantity) => { onUpdateQuantity(editingElement.id, newQuantity); setEditingElement(null); }} /> )}
            {viewingCheckResult && <AIResultModal result={viewingCheckResult} onClose={() => setViewingCheckResult(null)} />}
        </Card>
    );
});

interface QuantityEditModalProps { element: StructuralElement; onClose: () => void; onSave: (newQuantity: number) => void; }
const QuantityEditModal: React.FC<QuantityEditModalProps> = ({ element, onClose, onSave }) => {
    const [newQuantity, setNewQuantity] = useState(element.quantity);
    const handleSave = () => { if (!isNaN(newQuantity) && newQuantity > 0) { onSave(newQuantity); } };
    return (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex justify-center items-center z-50" onClick={onClose}>
            <div className="bg-white rounded-lg shadow-xl p-6 w-full max-w-sm" onClick={e => e.stopPropagation()}>
                <h3 className="text-lg font-bold mb-4">Modifică Numărul de Bucăți</h3>
                <p className="text-sm text-slate-600 mb-2">Element: <span className="font-semibold">{element.typeText}</span></p>
                <Input label="Introduceți noua valoare" type="number" value={newQuantity} onChange={(e) => setNewQuantity(parseInt(e.target.value, 10))} autoFocus />
                <div className="flex justify-end space-x-3 mt-6">
                    <Button onClick={onClose} variant="secondary">Anulează</Button>
                    <Button onClick={handleSave}>Salvează</Button>
                </div>
            </div>
        </div>
    );
};

interface ReportProps { 
    elements: StructuralElement[]; 
    contingencyFactor: number; 
    onFactorChange: (factor: number) => void;
    prices: PriceData | null;
}
const Report = React.memo<ReportProps>(({ elements, contingencyFactor, onFactorChange, prices }) => {
    
    interface CostBreakdownItem {
        material: string;
        quantity: number;
        unit: string;
        unitPrice: number;
        subtotal: number;
    }
    
    interface CostDetails {
        breakdown: CostBreakdownItem[];
        subtotal: number;
        contingencyAmount: number;
        total: number;
    }

    const [reportVisible, setReportVisible] = useState(false);
    const [costDetails, setCostDetails] = useState<CostDetails | null>(null);

    const totals = useMemo(() => {
        const result = {
            infrastructura: { volum: 0, cofraje: 0, armatura: 0, weight: 0 },
            suprastructura: { volum: 0, cofraje: 0, armatura: 0, weight: 0 },
            acoperis: { woodVolume: 0, roofArea: 0 }
        };
        elements.forEach(el => {
            if (el.category === 'infrastructura' || el.category === 'suprastructura') {
                const vol = calculateVolume(el.type, el.dimensions) * el.quantity;
                const arm = calculateReinforcement(vol, el.type);
                result[el.category].volum += vol;
                result[el.category].cofraje += calculateFormwork(el.type, el.dimensions) * el.quantity;
                result[el.category].armatura += arm;
                result[el.category].weight += (vol * 2.5) + (arm / 1000);
            } else if (el.category === 'acoperis') {
                result.acoperis.woodVolume += calculateWoodVolume(el.type, el.dimensions) * el.quantity;
                result.acoperis.roofArea += calculateRoofArea(el.type, el.dimensions) * el.quantity;
            }
        });
        return result;
    }, [elements]);

    const renderReportSection = (data: { [key:string]: number }, title: string, factor: number) => {
        const hasData = Object.values(data).some(val => val > 0);
        if (!hasData) return null;
        
        return (
            <div>
                <h4 className="font-bold text-lg text-slate-700 border-b-2 border-slate-300 pb-2 mb-3">{title}</h4>
                <div className="space-y-2 text-sm">
                    {data.volum > 0 && <div className="flex justify-between"><span className="text-slate-600">Volum Beton Total:</span> <span className="font-mono font-semibold">{(data.volum * factor).toFixed(2)} m³</span></div>}
                    {data.cofraje > 0 && <div className="flex justify-between"><span className="text-slate-600">Cofraje Totale:</span> <span className="font-mono font-semibold">{(data.cofraje * factor).toFixed(2)} m²</span></div>}
                    {data.armatura > 0 && <div className="flex justify-between"><span className="text-slate-600">Armatură Totală:</span> <span className="font-mono font-semibold">{(data.armatura * factor).toFixed(2)} kg</span></div>}
                    {data.weight > 0 && <div className="flex justify-between"><span className="text-slate-600">Greutate Totală Elemente:</span> <span className="font-mono font-semibold">{(data.weight * factor).toFixed(2)} t</span></div>}
                    {data.woodVolume > 0 && <div className="flex justify-between"><span className="text-slate-600">Volum Lemn Total:</span> <span className="font-mono font-semibold">{(data.woodVolume * factor).toFixed(3)} m³</span></div>}
                    {data.roofArea > 0 && <div className="flex justify-between"><span className="text-slate-600">Suprafață Învelitoare:</span> <span className="font-mono font-semibold">{(data.roofArea * factor).toFixed(2)} m²</span></div>}
                </div>
            </div>
        );
    }
    
    const getConcretePriceKey = (className: string): keyof PriceData => {
        return `concrete${className.replace('/', '_')}` as keyof PriceData;
    };

    const handleCalculateTotalCost = () => {
        if (!prices) {
            alert('Vă rugăm să căutați mai întâi prețurile materialelor folosind Asistentul AI.');
            return;
        }

        const materialMap: { [key: string]: { quantity: number; unit: string; unitPrice: number; } } = {};

        const addToMap = (name: string, unit: string, quantity: number, unitPrice: number) => {
            if (quantity <= 0 || unitPrice <= 0) return;
            if (!materialMap[name]) {
                materialMap[name] = { quantity: 0, unit, unitPrice };
            }
            materialMap[name].quantity += quantity;
        };

        elements.forEach(el => {
            if (el.category === 'infrastructura' || el.category === 'suprastructura') {
                const vol = calculateVolume(el.type, el.dimensions) * el.quantity;
                const formwork = calculateFormwork(el.type, el.dimensions) * el.quantity;
                const reinforcement = calculateReinforcement(vol, el.type);
                
                const concretePriceKey = getConcretePriceKey(el.concreteClass!);
                const concretePrice = prices[concretePriceKey] || 0;
                
                addToMap(`Beton ${el.concreteClass!}`, 'm³', vol, concretePrice);
                addToMap('Cofraje', 'm²', formwork, prices.formwork || 0);
                addToMap('Oțel beton', 'kg', reinforcement, prices.steel || 0);

            } else if (el.category === 'acoperis') {
                const wood = calculateWoodVolume(el.type, el.dimensions) * el.quantity;
                const roof = calculateRoofArea(el.type, el.dimensions) * el.quantity;
                addToMap('Cherestea acoperiș', 'm³', wood, prices.wood || 0);
                addToMap('Învelitoare acoperiș', 'm²', roof, prices.roofing || 0);
            }
        });

        const breakdown: CostBreakdownItem[] = Object.entries(materialMap).map(([material, data]) => ({
            material,
            quantity: data.quantity,
            unit: data.unit,
            unitPrice: data.unitPrice,
            subtotal: data.quantity * data.unitPrice,
        }));
    
        const subtotal = breakdown.reduce((acc, item) => acc + item.subtotal, 0);
        const total = subtotal * contingencyFactor;
        const contingencyAmount = total - subtotal;
    
        setCostDetails({
            breakdown,
            subtotal,
            contingencyAmount,
            total,
        });
    };

    return (
        <Card>
            <CardTitle subtitle="Aplicați un factor de siguranță și generați raportul final.">4. Raport Centralizator</CardTitle>
            <div className="flex flex-col sm:flex-row gap-4 items-end">
                <div className="flex-grow">
                    <Input label="Factor Adaos (ex: 1.05 pt 5%)" id="factorAdaos" type="number" step="0.01" min="1" value={contingencyFactor} onChange={e => onFactorChange(parseFloat(e.target.value) || 1)} />
                </div>
                <Button onClick={() => setReportVisible(true)} disabled={elements.length === 0}> Generează Raport </Button>
                 <Button onClick={handleCalculateTotalCost} disabled={!prices || elements.length === 0} variant="secondary"> 
                    <IconCalculator />
                    Preț Total 
                </Button>
            </div>
            
            {reportVisible && elements.length > 0 && (
                <div className="mt-6 p-6 bg-slate-100 rounded-lg space-y-6">
                    {renderReportSection(totals.infrastructura, 'CANTITĂȚI INFRASTRUCTURĂ', contingencyFactor)}
                    {renderReportSection(totals.suprastructura, 'CANTITĂȚI SUPRASTRUCTURĂ', contingencyFactor)}
                    {renderReportSection(totals.acoperis, 'CANTITĂȚI ACOPERIȘ', contingencyFactor)}
                </div>
            )}
            
            {costDetails && (
                <div className="mt-6 p-4 sm:p-6 bg-green-50 border border-green-200 rounded-lg space-y-4">
                    <h4 className="font-bold text-lg text-green-800">Detaliere Estimare Cost</h4>
                    
                    <div className="overflow-x-auto">
                        <table className="w-full text-sm text-left text-slate-700">
                            <thead className="text-xs text-green-800 uppercase bg-green-200">
                                <tr>
                                    <th scope="col" className="px-4 py-2">Material</th>
                                    <th scope="col" className="px-4 py-2 text-right">Cantitate</th>
                                    <th scope="col" className="px-4 py-2 text-center">U.M.</th>
                                    <th scope="col" className="px-4 py-2 text-right">Preț Unitar</th>
                                    <th scope="col" className="px-4 py-2 text-right">Subtotal</th>
                                </tr>
                            </thead>
                            <tbody>
                                {costDetails.breakdown.map((item, index) => (
                                    <tr key={index} className="border-b border-green-200">
                                        <td className="px-4 py-2 font-medium text-slate-800">{item.material}</td>
                                        <td className="px-4 py-2 text-right font-mono">{item.quantity.toFixed(2)}</td>
                                        <td className="px-4 py-2 text-center">{item.unit}</td>
                                        <td className="px-4 py-2 text-right font-mono">{item.unitPrice.toLocaleString('ro-RO', {minimumFractionDigits: 2})}</td>
                                        <td className="px-4 py-2 text-right font-mono font-semibold text-slate-800">{item.subtotal.toLocaleString('ro-RO', { style: 'currency', currency: 'RON' })}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
            
                    <div className="pt-4 border-t border-green-300 space-y-2 text-right">
                         <div className="flex justify-end items-baseline gap-4">
                            <span className="text-base font-semibold text-green-800">Subtotal Materiale:</span>
                            <span className="font-mono text-lg font-bold text-green-900">
                                {costDetails.subtotal.toLocaleString('ro-RO', { style: 'currency', currency: 'RON' })}
                            </span>
                        </div>
                         <div className="flex justify-end items-baseline gap-4">
                            <span className="text-sm text-green-700">Adaos ({(contingencyFactor * 100 - 100).toFixed(0)}%):</span>
                            <span className="font-mono text-base text-green-800">
                                {costDetails.contingencyAmount.toLocaleString('ro-RO', { style: 'currency', currency: 'RON' })}
                            </span>
                        </div>
                         <div className="flex justify-end items-baseline gap-4 mt-2">
                            <span className="text-lg font-bold text-green-800">ESTIMARE COST TOTAL:</span>
                            <span className="font-mono text-2xl font-extrabold text-green-900">
                                {costDetails.total.toLocaleString('ro-RO', { style: 'currency', currency: 'RON' })}
                            </span>
                        </div>
                    </div>
                </div>
            )}
        </Card>
    );
});

interface PriceAssistantProps { 
    elements: StructuralElement[];
    onPricesFetched: (prices: PriceData) => void;
}
interface PriceAssistantResult {
    text: string;
    sources: GroundingChunk[];
    parsed: PriceData;
}
const PriceAssistant = React.memo<PriceAssistantProps>(({ elements, onPricesFetched }) => {
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [result, setResult] = useState<PriceAssistantResult | null>(null);

    const handleSearch = async () => {
        if (!ai) { setError("AI Client nu este initializat. Verificați cheia API."); return; }
        setLoading(true); setError(''); setResult(null);

        const concreteClasses = [...new Set(elements.filter(el => el.concreteClass).map(el => el.concreteClass))];
        const hasConcrete = elements.some(el => el.category === 'infrastructura' || el.category === 'suprastructura');
        const hasRoofs = elements.some(el => el.category === 'acoperis');

        const materialsPromptArr: string[] = [];
        const jsonSchema: {[key: string]: { type: Type, description: string }} = {};
        
        const addMaterial = (key: keyof PriceData, description: string) => {
             materialsPromptArr.push(description);
             jsonSchema[key] = { type: Type.NUMBER, description: `Preț mediu ${description} în RON.` };
        };
        
        if (hasConcrete) {
            addMaterial('steel', 'oțel beton fasonat (per kg)');
            addMaterial('formwork', 'scândură pentru cofraje (per m²)');
        }
        if (hasRoofs) {
            addMaterial('wood', 'cherestea pentru construcții acoperiș (per m³)');
            addMaterial('roofing', 'învelitoare acoperiș (ex: țiglă metalică, per m²)');
        }
        concreteClasses.forEach(c => {
             const key = `concrete${c.replace('/','_')}` as keyof PriceData;
             addMaterial(key, `beton clasa ${c} (per m³)`);
        });
        
        try {
            // Step 1: Get text analysis with sources using Google Search
            const analysisPrompt = `Folosind căutarea pe web, te rog să faci o analiză detaliată a prețurilor medii actuale în RON, în România, pentru următoarele materiale de construcții: ${materialsPromptArr.join(', ')}. Pentru fiecare material, oferă un interval de preț (ex: 'variază între X și Y RON') și menționează pe scurt factorii care influențează costul (calitate, producător, regiune etc.). Prezintă informația într-un mod clar și ușor de citit. La final, listează URL-urile surselor consultate.`;
            
            const analysisResponse = await ai.models.generateContent({
                model: "gemini-2.5-flash",
                contents: analysisPrompt,
                config: {
                    tools: [{ googleSearch: {} }],
                },
            });

            const analysisText = analysisResponse.text;
            const sources = (analysisResponse.candidates?.[0]?.groundingMetadata?.groundingChunks || []) as GroundingChunk[];

            if (!analysisText) {
                throw new Error("Analiza text nu a putut fi generată.");
            }

            // Step 2: Extract structured JSON data from the analysis text
            const jsonExtractionPrompt = `Pe baza următoarei analize de prețuri:\n\n---\n${analysisText}\n---\n\nExtrage prețurile MEDII și returnează-le într-un obiect JSON. Folosește EXCLUSIV următoarea schemă și denumiri de chei. Nu adăuga niciun text explicativ, comentarii sau formatare în jurul obiectului JSON. Răspunsul tău trebuie să fie doar JSON-ul.`;

            const jsonResponse = await ai.models.generateContent({
                model: "gemini-2.5-flash",
                contents: jsonExtractionPrompt,
                config: {
                    responseMimeType: "application/json",
                    responseSchema: {
                        type: Type.OBJECT,
                        properties: jsonSchema,
                    }
                }
            });

            let priceData: PriceData = {};
            try {
                priceData = JSON.parse(jsonResponse.text);
            } catch (e) {
                 console.error("Failed to parse JSON from AI response:", e, "\nJSON text:", jsonResponse.text);
                 setError('AI-ul a returnat un format JSON invalid. Încercați din nou.');
                 setLoading(false);
                 return;
            }

            setResult({ text: analysisText, sources: sources, parsed: priceData });
            onPricesFetched(priceData);

        } catch(e) {
            console.error(e);
            setError(`A apărut o eroare la interogarea AI: ${(e as Error).message}. Vă rugăm încercați mai târziu.`);
        } finally {
            setLoading(false);
        }
    };

    return (
        <Card>
            <CardTitle subtitle="Utilizați AI pentru a căuta prețuri estimative pentru materialele din proiect.">Asistent Prețuri AI</CardTitle>
            <Button onClick={handleSearch} disabled={elements.length === 0 || loading || !ai} variant="special">
                {loading && <Spinner />}
                <IconSparkles />
                Caută prețuri materiale
            </Button>

            {error && <div className="mt-4 text-red-600 bg-red-100 p-3 rounded-lg">{error}</div>}
            
            {result && (
                <div className="mt-6 space-y-4">
                     <div className="prose prose-sm max-w-none text-slate-700 bg-slate-50 p-4 rounded-lg border border-slate-200">
                        <h4 className="font-bold text-slate-800 mb-2 not-prose">Analiză Prețuri AI</h4>
                        <div dangerouslySetInnerHTML={{ __html: result.text.replace(/\n/g, '<br />') }} />
                    </div>
                    {result.sources.length > 0 && (
                        <div className="p-4 bg-indigo-50 rounded-lg">
                            <h4 className="font-bold text-slate-800 mb-2">Surse Consultate</h4>
                            <ul className="list-disc list-inside space-y-1">
                                {result.sources.map((source, index) => (
                                    <li key={index} className="text-sm truncate">
                                        <a href={source.web.uri} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline" title={source.web.title || source.web.uri}>
                                            {source.web.title || source.web.uri}
                                        </a>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                </div>
            )}
        </Card>
    )
});


// =================================================================================
// 6. MAIN APP COMPONENT
// =================================================================================

export default function App() {
    const [elements, setElements] = useState<StructuralElement[]>([]);
    const [selectedElementId, setSelectedElementId] = useState<number | null>(null);
    const [contingencyFactor, setContingencyFactor] = useState(1.05);
    const [prices, setPrices] = useState<PriceData | null>(null);
    const [tab, setTab] = useState<'calculator' | 'santier'>('calculator');

    const handleAddElement = useCallback((newElementData: Omit<StructuralElement, 'id'>) => {
        const newElement: StructuralElement = { ...newElementData, id: Date.now() + Math.random(), };
        setElements(prev => [...prev, newElement]);
        setSelectedElementId(newElement.id);
    }, []);

    const handleDeleteElements = useCallback((idsToDelete: number[]) => {
        setElements(prev => prev.filter(el => !idsToDelete.includes(el.id)));
        if(idsToDelete.includes(selectedElementId as number)) { setSelectedElementId(null); }
    }, [selectedElementId]);

    const handleUpdateQuantity = useCallback((id: number, newQuantity: number) => {
        setElements(prev => prev.map(el => el.id === id ? { ...el, quantity: newQuantity } : el));
    }, []);
    
    const handleSelectElement = useCallback((id: number) => { setSelectedElementId(id); }, []);
    
    const selectedElement = useMemo(() => {
        return elements.find(el => el.id === selectedElementId);
    }, [elements, selectedElementId]);

    return (
        <div className="min-h-screen bg-slate-50 text-slate-800 p-4 sm:p-6 lg:p-8">
            <header className="text-center mb-8">
                <h1 className="text-4xl font-extrabold text-slate-900 tracking-tight">Calculator Cantități Construcții</h1>
                <p className="mt-2 text-lg text-slate-600">Dezvoltat de ing. Ioan CONSTANTIN</p>
            </header>

            <nav className="max-w-[90rem] mx-auto mb-8 flex justify-center gap-2" role="tablist">
                {([['calculator', 'Calculator cantități'], ['santier', 'Șantier: verificări cu telefonul']] as const).map(([k, label]) => (
                    <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
                        className={`px-5 py-2 rounded-full font-semibold border transition ${tab === k ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'}`}>
                        {label}
                    </button>
                ))}
            </nav>

            {tab === 'santier' && <SantierPanel />}

            <main className={`max-w-[90rem] mx-auto grid grid-cols-1 xl:grid-cols-2 gap-8 ${tab === 'calculator' ? '' : 'hidden'}`}>
                <div className="flex flex-col gap-8">
                   <ElementForm onAddElement={handleAddElement} />
                   <SectionCanvas element={selectedElement} />
                   <PriceAssistant elements={elements} onPricesFetched={setPrices}/>
                </div>
                <div className="flex flex-col gap-8">
                   <ElementsTable 
                        elements={elements} 
                        selectedElementId={selectedElementId}
                        onSelectElement={handleSelectElement}
                        onUpdateQuantity={handleUpdateQuantity}
                        onDeleteElements={handleDeleteElements}
                   />
                   <Report 
                        elements={elements}
                        contingencyFactor={contingencyFactor}
                        onFactorChange={setContingencyFactor}
                        prices={prices}
                   />
                </div>
            </main>
        </div>
    );
}
