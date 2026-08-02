import './ScopeCreepStartPageWrapper.css';
import ScopeCreepStart from './ScopeCreepStartPage';

type ScopeCreepStartPageWrapperProps = {
  projectId: string;
};

export default function ScopeCreepStartPageWrapper({ projectId }: ScopeCreepStartPageWrapperProps) {
  return <ScopeCreepStart projectId={projectId} />;
}

export type { ScopeCreepStartPageWrapperProps };
