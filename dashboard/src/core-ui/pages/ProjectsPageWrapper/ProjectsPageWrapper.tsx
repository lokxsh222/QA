import './ProjectsPageWrapper.css';
import ProjectsPage, { type ProjectsPageProps } from './ProjectsPage';

export default function ProjectsPageWrapper(props: ProjectsPageProps) {
  return <ProjectsPage {...props} />;
}

export type { ProjectsPageProps };
