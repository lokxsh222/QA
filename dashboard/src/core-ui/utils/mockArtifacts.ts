// Mock data generators
export const generateId = () => Math.random().toString(36).substring(2, 9);

export const MOCK_PRD_SECTIONS = [
  { id: 's1', title: '1. Introduction', content: 'Overview of the project goals and scope.' },
  { id: 's2', title: '2. User Personas', content: 'Detailed descriptions of target users.' },
  { id: 's3', title: '3. Functional Requirements', content: 'Core features and functionality.' },
  { id: 's4', title: '4. Non-Functional Requirements', content: 'Performance, security, and scalability.' },
  { id: 's5', title: '5. UI/UX Guidelines', content: 'Design principles and interface requirements.' },
];

export const MOCK_CAPABILITIES = [
  { id: 'cap1', name: 'User Authentication', risk: 'High', reqCount: 5 },
  { id: 'cap2', name: 'Product Catalog', risk: 'Medium', reqCount: 12 },
  { id: 'cap3', name: 'Shopping Cart', risk: 'High', reqCount: 8 },
  { id: 'cap4', name: 'Order Processing', risk: 'Critical', reqCount: 15 },
  { id: 'cap5', name: 'Payment Gateway', risk: 'Critical', reqCount: 6 },
];

export const MOCK_EPICS = [
  {
    id: 'epic1',
    name: 'Authentication Module',
    features: [
      { id: 'feat1', name: 'Email Signup' },
      { id: 'feat2', name: 'Social Login' },
      { id: 'feat3', name: 'Password Reset' },
    ]
  },
  {
    id: 'epic2',
    name: 'Shopping Experience',
    features: [
      { id: 'feat4', name: 'Product Search' },
      { id: 'feat5', name: 'Filter & Sort' },
      { id: 'feat6', name: 'Product Detail Page' },
    ]
  }
];

export const MOCK_STORIES = [
  {
    id: 'US-101',
    title: 'User Registration',
    asA: 'New User',
    iWant: 'to create an account with my email',
    soThat: 'I can save my preferences and order history',
    ac: [
      'User can enter email and password',
      'Password must be strong (8+ chars, 1 special)',
      'Email must be verified via link',
      'Error message shown if email exists'
    ],
    confidence: 0.95,
    quality: 92
  },
  {
    id: 'US-102',
    title: 'Login',
    asA: 'Returning User',
    iWant: 'to log in to my account',
    soThat: 'I can access my saved data',
    ac: [
      'User enters email and password',
      'System validates credentials',
      'Session token is generated',
      'Redirect to dashboard on success'
    ],
    confidence: 0.98,
    quality: 95
  }
];

export const MOCK_GHERKIN = `Feature: User Registration

  Scenario: Successful Registration
    Given I am on the registration page
    When I enter a valid email "user@example.com"
    And I enter a strong password "Pass123!"
    And I click "Register"
    Then I should see a success message
    And I should receive a verification email

  Scenario: Existing Email
    Given I am on the registration page
    When I enter an existing email "existing@example.com"
    And I enter a password
    And I click "Register"
    Then I should see an error "Email already in use"`;
