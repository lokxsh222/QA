Object subclass: #BankAccount
    instanceVariableNames: 'accountNumber balance owner transactions'
    classVariableNames: ''
    poolDictionaries: ''
    category: 'Finance-Core'!

!BankAccount methodsFor: 'initialization'!
initialize
    super initialize.
    balance := 0.
    transactions := OrderedCollection new.
! !

!BankAccount methodsFor: 'initialization'!
initializeWithOwner: anOwner accountNumber: aNumber
    self initialize.
    owner := anOwner.
    accountNumber := aNumber.
! !

!BankAccount methodsFor: 'accessing'!
balance
    ^ balance
! !

!BankAccount methodsFor: 'accessing'!
owner
    ^ owner
! !

!BankAccount methodsFor: 'accessing'!
accountNumber
    ^ accountNumber
! !

!BankAccount methodsFor: 'accessing'!
transactions
    ^ transactions copy
! !

!BankAccount methodsFor: 'operations'!
deposit: anAmount
    anAmount <= 0 ifTrue: [
        ^ self error: 'Deposit amount must be positive'
    ].
    balance := balance + anAmount.
    transactions add: (Transaction new
        type: #deposit;
        amount: anAmount;
        timestamp: DateAndTime now;
        balanceAfter: balance).
    ^ balance
! !

!BankAccount methodsFor: 'operations'!
withdraw: anAmount
    anAmount <= 0 ifTrue: [
        ^ self error: 'Withdrawal amount must be positive'
    ].
    anAmount > balance ifTrue: [
        ^ self error: 'Insufficient funds'
    ].
    balance := balance - anAmount.
    transactions add: (Transaction new
        type: #withdrawal;
        amount: anAmount;
        timestamp: DateAndTime now;
        balanceAfter: balance).
    ^ balance
! !

!BankAccount methodsFor: 'operations'!
transferTo: anotherAccount amount: anAmount
    self withdraw: anAmount.
    anotherAccount deposit: anAmount.
    ^ true
! !

!BankAccount methodsFor: 'reporting'!
printStatement
    | stream |
    stream := WriteStream on: String new.
    stream
        nextPutAll: 'Account Statement for: '; nextPutAll: owner; cr;
        nextPutAll: 'Account #: '; nextPutAll: accountNumber; cr;
        nextPutAll: '---'; cr.
    transactions do: [:t |
        stream
            nextPutAll: t timestamp printString; 
            nextPutAll: ' | ';
            nextPutAll: t type; 
            nextPutAll: ' | $';
            nextPutAll: t amount printString;
            nextPutAll: ' | Balance: $';
            nextPutAll: t balanceAfter printString; cr].
    stream nextPutAll: '---'; cr;
        nextPutAll: 'Current Balance: $'; nextPutAll: balance printString.
    ^ stream contents
! !

Object subclass: #Transaction
    instanceVariableNames: 'type amount timestamp balanceAfter'
    classVariableNames: ''
    poolDictionaries: ''
    category: 'Finance-Core'!

!Transaction methodsFor: 'accessing'!
type
    ^ type
! !

!Transaction methodsFor: 'accessing'!
type: aSymbol
    type := aSymbol
! !

!Transaction methodsFor: 'accessing'!
amount
    ^ amount
! !

!Transaction methodsFor: 'accessing'!
amount: aNumber
    amount := aNumber
! !

!Transaction methodsFor: 'accessing'!
timestamp
    ^ timestamp
! !

!Transaction methodsFor: 'accessing'!
timestamp: aDateAndTime
    timestamp := aDateAndTime
! !

!Transaction methodsFor: 'accessing'!
balanceAfter
    ^ balanceAfter
! !

!Transaction methodsFor: 'accessing'!
balanceAfter: aNumber
    balanceAfter := aNumber
! !
