WAComponent subclass: #CustomerPortalApp
    instanceVariableNames: 'currentUser loginComponent dashboardComponent accountComponent'
    classVariableNames: ''
    poolDictionaries: ''
    category: 'CustomerPortal-UI'!

!CustomerPortalApp methodsFor: 'rendering'!
renderContentOn: html
    currentUser isNil
        ifTrue: [ self renderLoginOn: html ]
        ifFalse: [ self renderDashboardOn: html ]
! !

!CustomerPortalApp methodsFor: 'rendering'!
renderLoginOn: html
    html div class: 'login-container'; with: [
        html heading level: 2; with: 'Customer Portal Login'.
        html form with: [
            html div class: 'form-group'; with: [
                html label with: 'Username'.
                html textInput on: #username of: self.
            ].
            html div class: 'form-group'; with: [
                html label with: 'Password'.
                html passwordInput on: #password of: self.
            ].
            html submitButton
                callback: [ self doLogin ];
                with: 'Sign In'.
        ].
    ].
! !

!CustomerPortalApp methodsFor: 'rendering'!
renderDashboardOn: html
    html div class: 'dashboard'; with: [
        self renderNavBarOn: html.
        self renderAccountSummaryOn: html.
        self renderRecentTransactionsOn: html.
        self renderQuickActionsOn: html.
    ].
! !

!CustomerPortalApp methodsFor: 'rendering'!
renderNavBarOn: html
    html div class: 'navbar'; with: [
        html span class: 'brand'; with: 'Customer Portal'.
        html span class: 'user-info'; with: currentUser fullName.
        html anchor
            callback: [ self doLogout ];
            with: 'Sign Out'.
    ].
! !

!CustomerPortalApp methodsFor: 'rendering'!
renderAccountSummaryOn: html
    | accounts |
    accounts := currentUser accounts.
    html div class: 'account-summary'; with: [
        html heading level: 3; with: 'Your Accounts'.
        html unorderedList: (accounts collect: [:acct |
            html listItem class: 'account-card'; with: [
                html div class: 'account-name'; with: acct name.
                html div class: 'account-balance'; with: '$', acct balance printString.
                html div class: 'account-number'; with: acct maskedNumber.
            ].
        ]).
    ].
! !

!CustomerPortalApp methodsFor: 'rendering'!
renderRecentTransactionsOn: html
    | recentTxns |
    recentTxns := currentUser primaryAccount transactions last: 5.
    html div class: 'recent-transactions'; with: [
        html heading level: 3; with: 'Recent Transactions'.
        html table class: 'txn-table'; with: [
            html tableHead with: [
                html tableRow with: [
                    html tableHeading with: 'Date'.
                    html tableHeading with: 'Description'.
                    html tableHeading with: 'Amount'.
                ].
            ].
            html tableBody with: [
                recentTxns do: [:txn |
                    html tableRow with: [
                        html tableData with: txn date printString.
                        html tableData with: txn description.
                        html tableData
                            class: (txn isDebit ifTrue: ['debit'] ifFalse: ['credit']);
                            with: txn formattedAmount.
                    ].
                ].
            ].
        ].
    ].
! !

!CustomerPortalApp methodsFor: 'rendering'!
renderQuickActionsOn: html
    html div class: 'quick-actions'; with: [
        html heading level: 3; with: 'Quick Actions'.
        html div class: 'action-buttons'; with: [
            html anchor class: 'btn btn-primary';
                callback: [ self openTransferDialog ];
                with: 'Transfer Funds'.
            html anchor class: 'btn btn-secondary';
                callback: [ self openPaymentDialog ];
                with: 'Pay Bill'.
            html anchor class: 'btn btn-outline';
                callback: [ self viewStatements ];
                with: 'View Statements'.
        ].
    ].
! !

!CustomerPortalApp methodsFor: 'actions'!
doLogin
    | user |
    user := UserService authenticate: username password: password.
    user isNil
        ifTrue: [ self showError: 'Invalid credentials' ]
        ifFalse: [
            currentUser := user.
            self answer: user.
        ].
! !

!CustomerPortalApp methodsFor: 'actions'!
doLogout
    currentUser := nil.
    self session unregister: self.
! !

!CustomerPortalApp methodsFor: 'actions'!
openTransferDialog
    | dialog result |
    dialog := TransferDialog new.
    dialog sourceAccounts: currentUser accounts.
    result := self call: dialog.
    result ifNotNil: [
        self showSuccess: 'Transfer completed successfully'.
    ].
! !
