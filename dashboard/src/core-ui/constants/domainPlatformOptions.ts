/** Domain options - same as execution page (Step1); sorted alphabetically by label */
const DOMAIN_OPTIONS_UNSORTED: { value: string; label: string }[] = [
  { value: 'BFSI', label: 'Banking & Financial Services (BFSI)' },
  { value: 'Healthcare', label: 'Healthcare & Life Sciences' },
  { value: 'Retail', label: 'Retail & E-Commerce' },
  { value: 'Telecom', label: 'Telecommunications' },
  { value: 'Manufacturing', label: 'Manufacturing & Supply Chain' },
  { value: 'Logistics', label: 'Logistics & Transportation' },
  { value: 'Education', label: 'Education & EdTech' },
  { value: 'Insurance', label: 'Insurance' },
  { value: 'Government', label: 'Government & Public Sector' },
  { value: 'IT-SaaS', label: 'Information Technology & SaaS' },
  { value: 'AI-Analytics', label: 'Data & Analytics / AI' },
  { value: 'Gaming-Media', label: 'Gaming & Media' },
  { value: 'Energy', label: 'Energy & Utilities' },
  { value: 'RealEstate', label: 'Real Estate & Construction' },
  { value: 'Travel', label: 'Travel & Hospitality' },
  { value: 'HR-Payroll', label: 'HR & Payroll Systems' },
  { value: 'FMCG', label: 'FMCG & Consumer Goods' },
  { value: 'CapitalMarkets', label: 'Capital Markets' },
  { value: 'Cybersecurity', label: 'Cybersecurity' },
  { value: 'Automotive', label: 'Automotive & Mobility' },
];

export const DOMAIN_OPTIONS: { value: string; label: string }[] = [...DOMAIN_OPTIONS_UNSORTED].sort((a, b) =>
  a.label.localeCompare(b.label, undefined, { sensitivity: 'base' })
);

/** Platform options - same as execution page; sorted alphabetically by label */
const PLATFORM_OPTIONS_UNSORTED: { value: string; label: string }[] = [
  { value: 'Web', label: 'Web Application' },
  { value: 'Mobile', label: 'Mobile App (iOS/Android)' },
  { value: 'API', label: 'API / Backend Service' },
];

export const PLATFORM_OPTIONS: { value: string; label: string }[] = [...PLATFORM_OPTIONS_UNSORTED].sort((a, b) =>
  a.label.localeCompare(b.label, undefined, { sensitivity: 'base' })
);
