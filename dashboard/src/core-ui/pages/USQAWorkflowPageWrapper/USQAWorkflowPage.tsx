import React from 'react';
import { useUSQAStore } from '@/core-api/redux/usqaStore';
import USQASetup from '@/core-ui/pages/USQASetupPageWrapper';
import USQAResults from '@/core-ui/pages/USQAResultsPageWrapper';

export default function USQAWorkflow() {
    const step = useUSQAStore((s) => s.step);
    if (step === 'results') return <USQAResults />;
    return <USQASetup />;
}

